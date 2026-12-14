(function () {
  const fs = require("fs");
  const os = require("os");
  const path = require("path");
  const { spawnSync } = require("child_process");

  // 与 lifeCycle.getDownloadFilePath 保持同一套落盘路径规则。
  function resolveUploadFilePath(flag) {
    if (!flag) {
      return "";
    }
    if (path.isAbsolute(flag)) {
      return flag;
    }
    return path.join("./data/api/upload/upload", flag);
  }

  const STAGE_DIR_PREFIX = "sf-notes-clipboard-";

  /**
   * macOS：经 osascript 的 JavaScript 桥把文件 URL 写进系统剪贴板，
   * 效果同 Finder 里选中多个文件按 ⌘C，粘贴方（浏览器 / Electron 应用）按文件引用逐个读取。
   */
  const MAC_CLIPBOARD_SCRIPT = [
    "ObjC.import(\"AppKit\");",
    "function run(argv) {",
    "  const pb = $.NSPasteboard.generalPasteboard;",
    "  const arr = $.NSMutableArray.array;",
    "  argv.forEach(function (p) { arr.addObject($.NSURL.fileURLWithPath(p)); });",
    "  // 剪贴板里已有内容时不先清空，writeObjects 会直接返回 false",
    "  pb.clearContents;",
    "  if (!pb.writeObjects(arr)) {",
    "    throw new Error(\"writeObjects failed\");",
    "  }",
    "  // 系统剪贴板服务是异步来取条目的，脚本进程写完立刻退出会丢掉后面的文件（实测 3 个以上只留下 2 个）",
    "  delay(0.5);",
    "  return \"ok\";",
    "}",
  ];

  /** 执行外部命令，成功返回 null，失败返回 Error */
  function runCommand(cmd, args) {
    const result = spawnSync(cmd, args, {
      encoding: "utf8",
      timeout: 15000,
      windowsHide: true,
    });
    if (result.error) {
      return result.error;
    }
    if (result.status !== 0) {
      const detail = String(result.stderr || result.stdout || "").trim();
      return new Error(detail || "exit " + result.status);
    }
    return null;
  }

  function copyToClipboardMac(stagePaths) {
    // 路径走 argv 传入，文件名里的空格、引号、中文都不需要转义
    const args = ["-l", "JavaScript"];
    MAC_CLIPBOARD_SCRIPT.forEach((line) => {
      args.push("-e", line);
    });
    args.push("--", ...stagePaths);
    return runCommand("osascript", args);
  }

  function copyToClipboardWin(stagePaths) {
    // Set-Clipboard -Path 写入的是文件下拉列表，等同于资源管理器里选中多个文件按 Ctrl+C
    const psPaths = stagePaths
      .map((p) => "'" + p.replace(/'/g, "''") + "'")
      .join(",");
    return runCommand("powershell", [
      "-NoProfile",
      "-Command",
      // 中文系统的报错默认按 GBK 输出，先切成 UTF-8 才能读
      "[Console]::OutputEncoding = [Text.Encoding]::UTF8; Set-Clipboard -Path " +
        psPaths,
    ]);
  }

  /** 去掉路径分隔符和 Windows 不允许的字符，防止原始文件名把暂存路径带出暂存目录 */
  function safeFileName(name) {
    const base = path
      .basename(String(name || ""))
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
      .trim();
    return !base || base === "." || base === ".." ? "file" : base;
  }

  /** 同名文件加序号，避免在暂存目录里互相覆盖 */
  function uniquePath(dir, fileName, usedPaths) {
    const ext = path.extname(fileName);
    const stem = fileName.slice(0, fileName.length - ext.length);
    let dest = path.join(dir, fileName);
    let index = 2;
    while (usedPaths.has(dest)) {
      dest = path.join(dir, `${stem} (${index})${ext}`);
      index++;
    }
    usedPaths.add(dest);
    return dest;
  }

  function removeDir(dir) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch (_) {}
  }

  /** 剪贴板每次只指向最新一次复制的暂存目录，旧目录里已经没有会被粘贴的文件 */
  function removeOldStageDirs(currentDir) {
    let entries = [];
    try {
      entries = fs.readdirSync(os.tmpdir());
    } catch (_) {
      return;
    }
    entries.forEach((name) => {
      if (name.indexOf(STAGE_DIR_PREFIX) !== 0) {
        return;
      }
      const dir = path.join(os.tmpdir(), name);
      if (dir !== currentDir) {
        removeDir(dir);
      }
    });
  }

  return function (argData, argParams) {
    //数据文件缺失/为空时框架传入 null，补成规范空值，避免 TypeError
    argData = argData || [];

    function fail(message) {
      return {
        isWrite: false,
        response: {
          code: 200,
          data: { success: false, message },
        },
      };
    }

    const platform = os.platform();
    if (platform !== "darwin" && platform !== "win32") {
      return fail("当前系统不支持复制文件到剪贴板");
    }

    // 按传入顺序取记录，文件已丢失的跳过
    const ids = Array.isArray(argParams && argParams.ids)
      ? argParams.ids.map(String)
      : [];
    const lostNames = [];
    const files = [];
    ids.forEach((id) => {
      const record = argData.find((el) => String(el.id) === id);
      if (!record) {
        return;
      }
      if (!fs.existsSync(resolveUploadFilePath(record.flag))) {
        lostNames.push(record.name);
        return;
      }
      files.push(record);
    });
    if (!files.length) {
      return fail(lostNames.length ? "文件已丢失，无法复制" : "没有可复制的文件");
    }

    // 落盘文件名是 upload_xxx、没有后缀，而粘贴方靠后缀判断文件类型，
    // 所以先按原始文件名拷到临时目录，再把临时目录里的文件放进剪贴板
    const stageDir = path.join(os.tmpdir(), STAGE_DIR_PREFIX + Date.now());
    const usedPaths = new Set();
    const stagePaths = [];
    let error = null;
    try {
      fs.mkdirSync(stageDir);
      files.forEach((file) => {
        const dest = uniquePath(stageDir, safeFileName(file.name), usedPaths);
        fs.copyFileSync(resolveUploadFilePath(file.flag), dest);
        stagePaths.push(dest);
      });
      error =
        platform === "darwin"
          ? copyToClipboardMac(stagePaths)
          : copyToClipboardWin(stagePaths);
    } catch (err) {
      error = err;
    }
    if (error) {
      removeDir(stageDir);
      return fail("复制到剪贴板失败: " + (error.message || error));
    }
    removeOldStageDirs(stageDir);

    return {
      isWrite: false,
      response: {
        code: 200,
        data: {
          success: true,
          count: stagePaths.length,
          lostNames,
        },
      },
    };
  };
})();
