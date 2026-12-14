import React, { useState, useEffect, useRef } from "react";
import SelfStyle from "./Welcome.less";
import { Layout, Space, BackTop, Tooltip, Popover, Switch } from "antd";
import moment from "moment";
import UDate from "@/common/utils/UDate";
import { IRouteComponentProps, ConnectRC, connect, NMDGlobal, Link } from "umi";
import NRouter from "@/../config/router/NRouter";
import { HomeFilled, QrcodeOutlined, CopyOutlined } from "@ant-design/icons";
import NApp from "./app/NApp";
import { enableMapSet } from "immer";
import NModel from "@/common/namespace/NModel";
import classNames from "classnames";
import Browser from "@/utils/browser";
import SBase from "@/common/service/SBase";
import UCopy from "@/common/utils/UCopy";
enableMapSet();
if (Browser.isMobile()) {
  try {
    const VConsole = require("vconsole");
    new VConsole();
  } catch (error) {
    //vConsole 在个别移动内核(如 Zen/Gecko 系)上初始化可能抛错,
    //这里在模块顶层执行,不兜住会中断整个应用渲染,表现为白屏
    console.warn("vConsole 初始化失败:", error);
  }
}

export interface IWelcomeProps extends IRouteComponentProps {
  MDGlobal: NMDGlobal.IState;
}
export const Welcome: ConnectRC<IWelcomeProps> = (props) => {
  window.umiHistory = props.history;
  window.umiDispatch = props.dispatch;
  useEffect(() => {
    let showHeader = props.MDGlobal.showHeader,
      controlLayout = props.MDGlobal.controlLayout;
    showHeader = true;

    if (
      [
        NRouter.projectSnippetPath,
        NRouter.swaggerPath,
        NRouter.apiDebugPath,
        NRouter.scriptPath,
      ].includes(props.match.path)
    ) {
      controlLayout = false;
    } else {
      controlLayout = true;
    }
    NModel.dispatch(
      new NMDGlobal.ARChangeSetting({
        showHeader,
        controlLayout,
      })
    );
    if (!NRouter.isHomePage(props.match.path)) {
      setTimeout(() => {
        const app = NApp.getAppInfoByPath(props.match.path);
        if (app) {
          document.title = app.name;
        }
      });
    }
  }, []);
  const actionBtnList = [<QRCodeBtn></QRCodeBtn>];
  return (
    <Layout
      className={classNames([
        SelfStyle.layout,
        { [SelfStyle.showHeader]: props.MDGlobal.showHeader },
        { [SelfStyle.controlLayout]: props.MDGlobal.controlLayout },
      ])}
    >
      <Layout.Header className={classNames([SelfStyle.header])}>
        {!NRouter.isHomePage(props.match.path) && (
          <Link to={NRouter.rootPath} className={SelfStyle.home}>
            <HomeFilled />
          </Link>
        )}
        <div className={SelfStyle.actions}>
          <Space size={24}>
            {actionBtnList.map((item, index) => (
              <div key={index} className={SelfStyle.item}>
                {item}
              </div>
            ))}
          </Space>
        </div>
        <div className={SelfStyle.times}>
          <DateTimeArea></DateTimeArea>
        </div>
      </Layout.Header>
      <Layout.Content className={SelfStyle.content}>
        {props.children}
      </Layout.Content>
      <BackTop visibilityHeight={800}></BackTop>
    </Layout>
  );
};
const DateTimeArea = () => {
  const [time, setTime] = useState("");
  const timeRef = useRef<number>();
  useEffect(() => {
    timeRef.current = window.setInterval(() => {
      const timeStr = moment().format(UDate.hms);
      setTime(timeStr);
    }, 1000);
    return () => {
      window.clearInterval(timeRef.current);
    };
  }, []);
  return <div className={SelfStyle.timeWrapper}>{time}</div>;
};
/** HTTP 与 HTTPS 互转时的端口,与 httpsProxy.js 的默认端口(8000/8443)对应 */
const HTTP_PORT = "8000";
const HTTPS_PORT = "8443";

/** 按协议开关生成访问链接:hostname 换成局域网 IP,端口按 HTTP/HTTPS 各自入口切换 */
const buildAccessUrl = (href: string, ip: string, useHttps: boolean) => {
  try {
    const urlObj = new URL(href);
    if (ip) {
      urlObj.hostname = ip;
    }
    urlObj.protocol = useHttps ? "https:" : "http:";
    urlObj.port = useHttps ? HTTPS_PORT : HTTP_PORT;
    return urlObj.toString();
  } catch (error) {
    //href 解析失败时兜底原样返回
    return href;
  }
};
const QRCodeBtn = () => {
  const QRCode = require("qrcode.react");
  const [visible, setVisible] = useState(false);
  const [useHttps, setUseHttps] = useState(
    window.location.protocol === "https:"
  );
  const [ip, setIp] = useState("");
  const url = buildAccessUrl(window.location.href, ip, useHttps);
  useEffect(() => {
    let isUnmount = false;
    SBase.getIpv4().then((rsp) => {
      const ip = rsp?.data;
      if (!ip || isUnmount) {
        return;
      }
      setIp(ip);
    });
    return () => {
      isUnmount = true;
    };
  }, []);
  const copyUrl = () => {
    UCopy.copyStr(url);
  };
  return (
    <Popover
      trigger="click"
      placement="bottom"
      visible={visible}
      onVisibleChange={setVisible}
      content={
        <div className={SelfStyle.qrPanel}>
          <Tooltip title="点击复制链接" placement="bottom">
            <div className={SelfStyle.qrCard} onClick={copyUrl}>
              <QRCode size={160} value={url} />
            </div>
          </Tooltip>
          <div className={SelfStyle.qrUrlRow}>
            <a
              className={SelfStyle.qrUrl}
              href={url}
              target="_blank"
              rel="noopener noreferrer"
            >
              {url}
            </a>
            <Tooltip title="点击复制" placement="right">
              <CopyOutlined className={SelfStyle.qrCopy} onClick={copyUrl} />
            </Tooltip>
          </div>
          <div className={SelfStyle.qrSwitchRow}>
            <span className={SelfStyle.qrProtoLabel}>HTTPS</span>
            <Switch
              checked={useHttps}
              onChange={(checked) => {
                setUseHttps(checked);
              }}
            />
          </div>
        </div>
      }
    >
      <Tooltip
        title={visible ? undefined : "手机访问入口"}
        placement="bottom"
      >
        <QrcodeOutlined className={SelfStyle.qrEntry} />
      </Tooltip>
    </Popover>
  );
};
export default connect(({ MDGlobal }: NModel.IState) => ({ MDGlobal }))(
  Welcome
);
