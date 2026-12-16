#!/usr/bin/env python3
"""Use the official EasyEDA Pro desktop CLI. No gateway, HTTP, or plug-in."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

VERSION = "1.1.0"
STEP_LIMIT = 20 * 1024 * 1024
PROBE = """
const d = await eda.dmt_SelectControl.getCurrentDocumentInfo();
if (!d || !d.uuid || !d.parentProjectUuid) throw new Error("No active project document");
return {editorVersion: await eda.sys_Environment.getEditorCurrentVersion(),
        document: d.uuid, project: d.parentProjectUuid, type: d.documentType};
"""
GUARD = """
const d = await eda.dmt_SelectControl.getCurrentDocumentInfo();
const a = __CLI__.args;
if (!d || d.uuid !== a.document || d.parentProjectUuid !== a.project ||
    d.documentType !== a.type) throw new Error("Active document changed or does not match");
"""
EXPORT = GUARD + """
if (d.documentType !== 3) throw new Error("Open the editable PCB tab");
const f = await eda.pcb_ManufactureData.get3DFile("board", "step", ["Component Model"], "Outfit", false);
if (!f || typeof f.text !== "function" || !f.size) throw new Error("No STEP returned");
if (f.size > a.limit) throw new Error("STEP exceeds JSON transfer limit");
const current = await eda.dmt_SelectControl.getCurrentDocumentInfo();
if (!current || current.uuid !== a.document || current.parentProjectUuid !== a.project ||
    current.documentType !== a.type) throw new Error("Active document changed during export");
return {project: d.parentProjectUuid, document: d.uuid, step: await f.text()};
"""


class CliError(Exception):
    pass


class Editor:
    def __init__(self, explicit, timeout):
        target = explicit or os.environ.get("LCEDA_PRO_BIN")
        exe = (shutil.which(target) if target else
               shutil.which("lceda-pro") or shutil.which("easyeda-pro"))
        if not exe:
            raise CliError("找不到嘉立创 EDA 专业版 CLI（需桌面版 4.1.70+）。请用 --cli 指定可执行文件。")
        self.exe, self.timeout = str(Path(exe).resolve()), timeout
        if os.name == "nt" and Path(self.exe).suffix.lower() != ".exe":
            raise CliError("Windows 请直接指定官方 .exe，不要使用 .cmd 或 .bat 包装器。")

    def raw(self, *args, source=None, grace=0):
        try:
            return subprocess.run(
                [self.exe, *args], input=source,
                stdin=subprocess.DEVNULL if source is None else None,
                capture_output=True, encoding="utf-8", errors="strict",
                timeout=self.timeout + grace, check=False, shell=False,
            )
        except subprocess.TimeoutExpired as exc:
            raise CliError("本地等待超时。若刚执行修改，编辑器可能仍在运行；先读回状态，不要自动重试。") from exc
        except (OSError, UnicodeError) as exc:
            raise CliError(f"无法运行或读取官方 CLI：{exc}") from exc

    def call(self, *args, source=None):
        p = self.raw(*args, source=source, grace=5)
        try:
            envelope = json.loads(p.stdout.removeprefix(chr(0xfeff)))
        except json.JSONDecodeError as exc:
            raise CliError(f"CLI 未返回有效 JSON（退出码 {p.returncode}）：{p.stderr.strip()[:280]}") from exc
        if not isinstance(envelope, dict) or envelope.get("ok") is not True or p.returncode:
            err = envelope.get("error", {}) if isinstance(envelope, dict) else {}
            raise CliError(f"CLI 调用失败（退出码 {p.returncode}）：{str(err)[:420]}。若操作可能已部分执行，先核对工程。")
        return envelope.get("value")

    def require(self, command, *flags):
        p = self.raw(*command, "--help")
        help_text = p.stdout + p.stderr
        if p.returncode or any(not re.search(r"(?<![\w-])" + re.escape(f) + r"(?![\w-])", help_text) for f in flags):
            raise CliError("当前版本帮助不支持所需选项；请用官方 --help 核对或升级桌面端，不回退到插件。")

    def invoke(self, session, source, args=None):
        argv = ["invoke", "--session", session, "--code-file", "-", "--timeout", str(self.timeout * 1000)]
        if args is not None:
            argv += ["--args", json.dumps(args, ensure_ascii=True)]
        # Stdin is source, not shell syntax. Use the default built-in eda context.
        return self.call(*argv, source=source)


def identity(value):
    if (not isinstance(value, dict) or not all(
        isinstance(value.get(k), str) and value[k].strip() for k in ("project", "document", "editorVersion")
    ) or type(value.get("type")) is not int):
        raise CliError("没有可核对的活动工程/图页，或版本返回格式不兼容。")
    return value


def ensure_target(d, argv):
    if d["project"] != argv.project or d["document"] != argv.document:
        raise CliError("工程或文档 UUID 不匹配，拒绝执行。请重新运行 inspect。")
    return {k: d[k] for k in ("project", "document", "type")}


def write_step(out, data, d):
    if not isinstance(data, dict) or data.get("project") != d["project"] or data.get("document") != d["document"]:
        raise CliError("导出结果缺少匹配的工程和文档标识。")
    raw = data.get("step")
    if not isinstance(raw, str) or len(raw) > STEP_LIMIT:
        raise CliError("STEP 为空或超过传输限制。")
    blob = raw.encode("utf-8")
    if (len(blob) > STEP_LIMIT or not blob.lstrip().startswith(b"ISO-10303-21;")
            or not blob.rstrip().endswith(b"END-ISO-10303-21;") or b"DATA;" not in blob):
        raise CliError("STEP 不完整或不是可识别的 STEP 文本。")
    out = out.resolve()
    if out.suffix.lower() not in {".step", ".stp"} or not out.parent.is_dir():
        raise CliError("使用已存在的输出目录与 .step/.stp 文件名。")
    manifest = out.with_name(out.name + ".json")
    if out.exists() or manifest.exists():
        raise CliError("不会覆盖 STEP 或来源清单；请选一个新文件名。")
    evidence = {
        "schema": "jlc-eda-cli-step/v1", "toolVersion": VERSION, "editorVersion": d["editorVersion"],
        "source": {"project": d["project"], "document": d["document"], "documentType": 3,
                   "componentModelsRequested": True, "autoGeneratedModels": False},
        "artifact": {"file": out.name, "bytes": len(blob), "sha256": hashlib.sha256(blob).hexdigest()},
    }
    created = []
    try:
        for path, payload in ((out, blob), (manifest, (json.dumps(evidence, indent=2) + "\n").encode("utf-8"))):
            with path.open("xb") as stream:
                created.append(path)
                stream.write(payload)
    except OSError:
        for path in created:
            path.unlink(missing_ok=True)
        raise
    return {"file": str(out), "manifest": str(manifest), "sha256": evidence["artifact"]["sha256"]}


def main(args=None):
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--cli", help="官方 lceda-pro / easyeda-pro 的路径")
    p.add_argument("--timeout", type=int, default=60, choices=range(1, 601), metavar="SECONDS")
    sub = p.add_subparsers(dest="command", required=True)
    for cmd in ("doctor", "sessions", "inspect", "run", "export-step"):
        a = sub.add_parser(cmd)
        if cmd in ("inspect", "run", "export-step"):
            a.add_argument("--session", required=True)
        if cmd in ("run", "export-step"):
            a.add_argument("--project", required=True)
            a.add_argument("--document", required=True)
        if cmd == "run":
            a.add_argument("--code-file", required=True, type=Path)
            a.add_argument("--execute", action="store_true", required=True,
                           help="执行已审阅的脚本；脚本可修改工程，先备份")
        if cmd == "export-step":
            a.add_argument("--out", type=Path, required=True)
    v = p.parse_args(args)
    if getattr(v, "session", "").startswith("-"):
        p.error("无效会话 ID")
    try:
        e = Editor(v.cli, v.timeout)
        if v.command == "doctor":
            e.require(("invoke",), "--session", "--code-file", "--args", "--timeout")
            result = e.call("doctor")
        elif v.command == "sessions":
            result = e.call("session", "list")
        else:
            e.require(("invoke",), "--session", "--code-file", "--args", "--timeout")
            d = identity(e.invoke(v.session, PROBE))
            if v.command == "inspect":
                result = d
            else:
                target = ensure_target(d, v)
                if v.command == "run":
                    if v.code_file.suffix.lower() != ".js" or v.code_file.stat().st_size > 2 * 1024 * 1024:
                        raise CliError("需要不超过 2 MiB 的 UTF-8 .js 脚本。")
                    result = e.invoke(v.session, GUARD + "\nreturn await (async () => {\n"
                                      + v.code_file.read_text(encoding="utf-8-sig") + "\n})();\n", target)
                else:
                    if target["type"] != 3:
                        raise CliError("在指定会话激活可编辑的 PCB 图页后再导出。")
                    payload = e.invoke(v.session, EXPORT, dict(target, limit=STEP_LIMIT))
                    result = write_step(v.out, payload, d)
        print(json.dumps({"ok": True, "value": result}, ensure_ascii=True, indent=2))
        return 0
    except (CliError, OSError, UnicodeError) as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=True), file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
