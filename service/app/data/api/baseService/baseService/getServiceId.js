(function () {
  return function (argData, argParams, external) {
    const os = require("os");
    return {
      isWrite: false,
      //data:argData,
      response: {
        code: 200,
        data: {
          success: true,
          // 标识当前这一个服务进程：前端分别经同源请求和浏览器回环地址请求各取一次，
          // 两次一致才说明浏览器就开在服务所在的电脑上（见 SFile.isServiceOnThisMachine）
          data: `${os.hostname()}#${process.pid}`,
        },
      },
    };
  };
})();
