(function () {
  return function (argData, argParams, external) {
    const os = require("os");
    let ip = "";
    let fallbackIp = "";
    let network = os.networkInterfaces();
    for (let key in network) {
      let env = network[key];
      for (var i = 0; i < env.length; i++) {
        if (env[i].family == "IPv4" && env[i].address != "127.0.0.1" && env[i].mac != "00:00:00:00:00:00" ) {
          // 169.254.x.x 是链路本地（DHCP 失败自分配）地址，手机扫码访问不到；
          // macOS 的 iPhone 接续等虚拟接口会挂这种地址且排在枚举末尾，不能让它覆盖真实局域网 IP。
          if (env[i].address.indexOf("169.254.") === 0) {
            fallbackIp = env[i].address;
          } else {
            ip = env[i].address;
          }
        }
      }
    }
    if (!ip) {
      ip = fallbackIp;
    }
    return {
      isWrite: false,
      //data:argData,
      response: {
        code: 200,
        data: {
          success: true,
          data: ip,
        },
      },
    };
  };
})();
