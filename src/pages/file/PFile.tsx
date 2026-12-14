import useRefreshView from "@/common/hooks/useRefreshView";
import { NRsp } from "@/common/namespace/NRsp";
import { UDownload } from "@/common/utils/UDownload";
import {
  DeleteOutlined,
  DownloadOutlined,
  InboxOutlined,
  ArrowLeftOutlined,
  EyeOutlined,
  CloseOutlined,
} from "@ant-design/icons";
import {
  Button,
  Modal,
  Slider,
  Space,
  Tooltip,
  Typography,
  Upload,
  message,
} from "antd";
import { PageFooter } from "@/common/components/page";
import { history } from "umi";
import Browser from "@/utils/browser";
import { RcCustomRequestOptions } from "antd/lib/upload/interface";

import { produce } from "immer";
import axios, { CancelTokenSource } from "axios";

import { floor } from "lodash";
import React, { FC, ReactNode, useEffect, useRef, useState } from "react";
import UWsBridge from "@/common/utils/UWsBridge";
import wsEvent from "@/common/constants/wsEvent";

import SelfStyle from "./LFile.less";
import NFile from "./NFile";
import SFile from "./SFile";
import serviceConfig from "@/../service/app/config.json";

const MIN_PREVIEW_SCALE = 0.02;
const MAX_PREVIEW_SCALE = 3;
const IMAGE_FILE_RE = /\.(png|jpe?g|gif|svg|webp|bmp|heic|heif|tiff?)$/i;

/**
 * 是否图片：优先看 MIME，再退回扩展名。
 * 相册来的照片（尤其 HEIC）常常只有 MIME 靠得住，光看扩展名会漏判。
 */
function isImageFile(name?: string, type?: string) {
  if (type && /^image\//i.test(type)) {
    return true;
  }
  return !!name && IMAGE_FILE_RE.test(name);
}

/**
 * 剪贴板图片的临时名（截图/网页复制出来的通常叫 image.png），
 * 换成「粘贴图片_时间」避免列表里全是同名文件。
 */
const PASTE_GENERIC_NAME_RE = /^image(?:\.\w+)?$/i;
const PASTE_KEY_TIP = /mac/i.test(
  typeof navigator === "undefined" ? "" : navigator.platform || ""
)
  ? "Command+V"
  : "Ctrl+V";

/** MIME → 扩展名，兜底 png */
function imageExtOfType(type: string) {
  const map: Record<string, string> = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/gif": "gif",
    "image/webp": "webp",
    "image/svg+xml": "svg",
    "image/bmp": "bmp",
    "image/x-icon": "ico",
  };
  return map[type.toLowerCase()] || "png";
}

function formatPasteTime(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    date.getFullYear() +
    pad(date.getMonth() + 1) +
    pad(date.getDate()) +
    "_" +
    pad(date.getHours()) +
    pad(date.getMinutes()) +
    pad(date.getSeconds())
  );
}

function renamePastedImage(file: File) {
  if (file.name && !PASTE_GENERIC_NAME_RE.test(file.name)) {
    return file;
  }
  const ext =
    (IMAGE_FILE_RE.exec(file.name || "")?.[1] || "").toLowerCase() ||
    imageExtOfType(file.type);
  return new File([file], `粘贴图片_${formatPasteTime(new Date())}.${ext}`, {
    type: file.type,
  });
}

export interface IPFileProps {}
const PFile: FC<IPFileProps> = (props) => {
  const isMobile = Browser.isMobile();
  const [fileRsp, setFileRsp] = useState<NRsp<NFile>>({
    list: [],
  });
  const previewImgRef = useRef<HTMLImageElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const uploadConfigMapRef = useRef<Map<File, NFile.IUploadConfig>>(new Map());
  const optionConfigMapRef = useRef<Map<string, NFile.IOptioncConfig>>(
    new Map()
  );
  const [previewRenderedSize, setPreviewRenderedSize] = useState({
    width: 0,
    height: 0,
  });
  const [previewConfig, setPreviewConfig] = useState({
    visible: false,
    src: "",
    scale: 1,
    naturalWidth: 0,
    naturalHeight: 0,
  });
  const [previewImageIndex, setPreviewImageIndex] = useState(0);
  const [imageList, setImageList] = useState<NFile[]>([]);
  const [allCopyLoading, setAllCopyLoading] = useState(false);
  // 「全部复制」写的是后台服务所在电脑的系统剪贴板，页面开在别的电脑上时不可用
  const [isServiceLocal, setIsServiceLocal] = useState(false);

  const refreshView = useRefreshView();
  useEffect(() => {
    getList();
    const off = UWsBridge.on(wsEvent.key.FILE, () => {
      getList();
    });
    return off;
  }, []);
  useEffect(() => {
    if (!previewConfig.visible) {
      return;
    }
    const rafId = window.requestAnimationFrame(() => {
      const rect = previewImgRef.current?.getBoundingClientRect();
      if (!rect) {
        return;
      }
      setPreviewRenderedSize({
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      });
    });
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [
    previewConfig.visible,
    previewConfig.scale,
    previewConfig.naturalWidth,
    previewConfig.naturalHeight,
  ]);

  // 键盘事件监听：左右箭头键切换预览图片
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!previewConfig.visible) return;
      if (e.repeat) return;
      
      const key = e.key;
      const code = e.code;
      const keyCode = e.keyCode;

      const isLeft = key === 'ArrowLeft' || code === 'ArrowLeft' || keyCode === 37;
      const isRight = key === 'ArrowRight' || code === 'ArrowRight' || keyCode === 39;

      if (isLeft) {
        e.preventDefault();
        handlePrevImage();
        return;
      }

      if (isRight) {
        e.preventDefault();
        handleNextImage();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [previewConfig.visible, handlePrevImage, handleNextImage]);
  useEffect(() => {
    if (isMobile) {
      return undefined;
    }
    let isUnmount = false;
    SFile.isServiceOnThisMachine().then((isLocal) => {
      if (!isUnmount) {
        setIsServiceLocal(isLocal);
      }
    });
    return () => {
      isUnmount = true;
    };
  }, []);
  // 粘贴上传：截图/复制的图片在剪贴板里是文件项，取出后走正常上传链路
  useEffect(() => {
    function onPaste(event: ClipboardEvent) {
      const clipboardData = event.clipboardData;
      if (!clipboardData) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      const pasteFiles: File[] = [];
      Array.from(clipboardData.items).forEach((item) => {
        if (item.kind !== "file") {
          return;
        }
        const file = item.getAsFile();
        if (!file || !isImageFile(file.name, file.type)) {
          return;
        }
        pasteFiles.push(renamePastedImage(file));
      });
      if (!pasteFiles.length) {
        return;
      }
      event.preventDefault();
      pasteFiles.forEach((file) => {
        enqueueUploadFile(file);
      });
    }
    document.addEventListener("paste", onPaste);
    return () => {
      document.removeEventListener("paste", onPaste);
    };
  }, []);
  return (
    <div>
      <Upload.Dragger
        multiple
        className={SelfStyle.uploadWrapper}
        customRequest={customRequest}
        showUploadList={false}
      >
        <p className="ant-upload-drag-icon">
          <InboxOutlined />
        </p>
        <p className="ant-upload-text">点击或拖拽上传</p>
        <p className="ant-upload-hint">
          支持 {PASTE_KEY_TIP} 直接粘贴图片（如截图）
        </p>
      </Upload.Dragger>
      {isMobile && (
        <div className={SelfStyle.mobileCameraWrap}>
          <Button type="primary" block onClick={() => cameraInputRef.current?.click()}>
            拍照上传
          </Button>
          <input
            ref={cameraInputRef}
            className={SelfStyle.hiddenInput}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={onCameraFileChange}
          />
        </div>
      )}
      <div className={SelfStyle.btnWrap}>
        <Space direction="horizontal" size={35}>
          {!isMobile && (
            <Tooltip
              title={
                isServiceLocal
                  ? "复制列表里的全部图片"
                  : "「全部复制」写入的是后台服务所在电脑的剪贴板，请在那台电脑上打开本页使用"
              }
            >
              <Button
                disabled={!isServiceLocal}
                loading={allCopyLoading}
                onClick={onAllCopy}
              >
                全部复制
              </Button>
            </Tooltip>
          )}
          <Button type="primary" onClick={onAllDownload}>
            全部下载
          </Button>
          <Button danger onClick={onAllDel}>
            全部删除
          </Button>
        </Space>
      </div>
      <div className={SelfStyle.fileListWrap}>
        {renderUploadFileList()}
        {fileRsp.list.map((item) =>
          renderFileList({
            key: item.id,
            name: item.name,
            item,
            type: item.type,
            uploadLoading: false,
          })
        )}
      </div>
      <Modal
        open={previewConfig.visible}
        footer={null}
        onCancel={onClosePreview}
        wrapClassName={SelfStyle.previewModalWrap}
        width="100vw"
        style={{ top: 0, margin: 0, maxWidth: "100vw", paddingBottom: 0 }}
        bodyStyle={{
          height: "calc(100vh - 55px)",
          padding: 0,
          overflow: "hidden",
        }}
        destroyOnClose
        title={
          previewRenderedSize.width ? (
            <span>
              图片预览 ({previewImageIndex + 1}/{imageList.length}){
                " "
              }
              <span style={{ color: "#888", fontSize: 14, marginLeft: 12 }}>
                ({previewRenderedSize.width} x {previewRenderedSize.height})
              </span>
            </span>
          ) : (
            <span>图片预览 ({previewImageIndex + 1}/{imageList.length})</span>
          )
        }
      >
        <div style={{ height: "100%", display: "flex", flexDirection: "column" }}>
          <div
            style={{
              flex: 1,
              overflow: "auto",
              background: "#1f1f1f",
              position: "relative",
            }}
            onWheel={onPreviewWheel}
          >
            <Button
              type="text"
              icon={<ArrowLeftOutlined />}
              onClick={handlePrevImage}
              style={{ position: 'absolute', left: 20, top: '50%', transform: 'translateY(-50%)', zIndex: 1, fontSize: '24px', color: '#fff', background: 'rgba(0, 0, 0, 0.5)', borderRadius: '50%', width: 40, height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            />
            <div
              style={{
                minWidth: "100%",
                minHeight: "100%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <img
                ref={previewImgRef}
                src={previewConfig.src}
                onLoad={(event) => {
                  const { naturalWidth, naturalHeight } = event.currentTarget;
                  const initialScale = Math.min(
                    MAX_PREVIEW_SCALE,
                    Math.max(
                      MIN_PREVIEW_SCALE,
                      Number((375 / Math.max(1, naturalWidth)).toFixed(2))
                    )
                  );
                  setPreviewConfig((prev) => ({
                    ...prev,
                    naturalWidth,
                    naturalHeight,
                    scale: initialScale,
                  }));
                }}
                style={{
                  display: "block",
                  width: previewConfig.naturalWidth
                    ? previewConfig.naturalWidth * previewConfig.scale
                    : "auto",
                  height: previewConfig.naturalHeight
                    ? previewConfig.naturalHeight * previewConfig.scale
                    : "auto",
                  maxWidth: "none",
                  maxHeight: "none",
                  transition: "width 0.08s linear, height 0.08s linear",
                  userSelect: "none",
                }}
              />
            </div>
            <Button
              type="text"
              icon={<ArrowLeftOutlined style={{ transform: 'rotate(180deg)' }} />}
              onClick={handleNextImage}
              style={{ position: 'absolute', right: 20, top: '50%', transform: 'translateY(-50%)', zIndex: 1, fontSize: '24px', color: '#fff', background: 'rgba(0, 0, 0, 0.5)', borderRadius: '50%', width: 40, height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            />
          </div>
          <div style={{ padding: "12px 24px", background: "#fff", borderTop: "1px solid #f0f0f0" }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 16,
              }}
            >
              <div style={{ flex: 1 }}>
                <Slider
                  min={MIN_PREVIEW_SCALE}
                  max={MAX_PREVIEW_SCALE}
                  step={0.01}
                  value={previewConfig.scale}
                  onChange={onPreviewSliderChange}
                />
              </div>
              {!isMobile && (
                <Button type="primary" onClick={onCopyImage}>
                  截图到剪贴板
                </Button>
              )}
              <Button onClick={onClosePreview}>
                关闭
              </Button>
            </div>
          </div>
        </div>
      </Modal>
      <PageFooter>
        {!isMobile && (
          <Button
            icon={<ArrowLeftOutlined />}
            onClick={() => history.push("/")}
          >
            返回
          </Button>
        )}
      </PageFooter>
    </div>
  );
  function onAllDownload() {
    fileRsp.list.forEach((item) => {
      onDownloadFile(item);
    });
  }
  function onAllDel() {
    let argRsp = { list: fileRsp.list };
    fileRsp.list.forEach((item) => {
      onDelFile(item, argRsp);
    });
  }
  function renderUploadFileList() {
    const list: ReactNode[] = [];
    uploadConfigMapRef.current.forEach((fileConfig, file) => {
      if (fileConfig.uploadLoading) {
        list.push(
          renderFileList({
            key: file.name,
            uploadFile: file,
            ...fileConfig,
          })
        );
      }
    });
    return list;
  }
  function renderFileList(
    params: {
      key: any;
      item?: NFile;
      uploadFile?: File;
    } & Partial<NFile.IUploadConfig>
  ) {
    const optionConfig = optionConfigMapRef.current.get(params.key);
    const isImage = isImageFile(params.name, params.type);

    return (
      <div key={params.key} className={SelfStyle.itemWrap}>
        <Typography.Text
          className={SelfStyle.name}
          ellipsis
          onClick={() => {
            if (!isImage || !params.item) {
              return;
            }
            // 手机内核写剪贴板基本不可用（ClipboardItem 不支持），点文件名直接开预览
            if (isMobile) {
              onOpenPreview(params.item);
              return;
            }
            onCopyFileImage(params.item);
          }}
          style={isImage ? { cursor: "pointer" } : undefined}
        >
          {params.name}
        </Typography.Text>
        <div className={SelfStyle.actions}>
          {params.uploadLoading ? (
            <>
              <div className={SelfStyle.loadingWrap}>
                {floor((params.loaded * 100) / params.total, 2)}%
              </div>
              <Button
                danger
                shape="circle"
                icon={<CloseOutlined />}
                onClick={() => onStopUpload(params)}
              ></Button>
            </>
          ) : (
            <Space size={16} style={{ display: 'flex', alignItems: 'center' }}>
              {isImage && params.item ? (
                <Button
                  icon={<EyeOutlined />}
                  shape="circle"
                  onClick={() => onOpenPreview(params.item)}
                ></Button>
              ) : (
                <div style={{ width: 32, height: 32 }}></div>
              )}
              <Button
                type="primary"
                loading={optionConfig?.downloadLoading}
                onClick={() => onDownloadFile(params.item)}
                icon={<DownloadOutlined />}
                shape="circle"
              ></Button>
              <Button
                loading={optionConfig?.delLoading}
                onClick={() => onDelFile(params.item)}
                danger
                icon={<DeleteOutlined />}
                shape="circle"
              ></Button>
            </Space>
          )}
        </div>
      </div>
    );
  }
  function finishDownloadLoading(fileId: string) {
    const optionConfig = optionConfigMapRef.current.get(fileId);
    if (optionConfig) {
      optionConfig.downloadLoading = false;
      refreshView();
    }
  }
  function onDownloadFile(file: NFile) {
    optionConfigMapRef.current.set(file.id, {
      downloadLoading: true,
    });
    refreshView();
    UDownload.download({
      name: file.name,
      url: SFile.getDownloadUrl(file.id),
    })
      .catch(() => {
        message.error('下载失败');
      })
      .finally(() => {
        finishDownloadLoading(file.id);
      });
  }
  function onDelFile(file: NFile, argRsp = fileRsp) {
    optionConfigMapRef.current.set(file.id, { delLoading: true });

    SFile.delItem(file.id).then((rsp) => {
      if (rsp.success) {
        const optionConfig = optionConfigMapRef.current.get(file.id);
        optionConfig.delLoading = false;

        const newArgRsp = NRsp.delItem(argRsp, (item) => item.id === file.id);
        if (argRsp !== fileRsp) {
          argRsp.list = newArgRsp.list;
        }
        setFileRsp(newArgRsp);

        refreshView();
      }
    });
  }
  function customRequest({ file }: RcCustomRequestOptions) {
    if (file instanceof File) {
      enqueueUploadFile(file);
    }
  }
  function onCameraFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file) {
      enqueueUploadFile(file);
    }
    event.target.value = "";
  }
  function onStopUpload(params: { uploadFile?: File; name?: string }) {
    const displayName = params.name || "该文件";
    Modal.confirm({
      title: "停止上传？",
      content: `「${displayName}」还没有传完，停止后不会保存到文件列表。`,
      okText: "停止",
      okType: "danger",
      cancelText: "继续上传",
      onOk: () => {
        const uploadFile = params.uploadFile;
        if (!uploadFile) {
          return;
        }
        const fileConfig = uploadConfigMapRef.current.get(uploadFile);
        if (!fileConfig || !fileConfig.uploadLoading) {
          // 确认弹窗打开期间已经传完，无需停止
          return;
        }
        fileConfig.cancelSource?.cancel("用户停止上传");
        uploadConfigMapRef.current = produce(uploadConfigMapRef.current, (drafData) => {
          drafData.delete(uploadFile);
        });
        refreshView();
        message.info("已停止上传");
      },
    });
  }
  function enqueueUploadFile(file: File) {
    const cancelSource = axios.CancelToken.source();
    uploadConfigMapRef.current = produce(uploadConfigMapRef.current, (drafData) => {
      drafData.set(file, {
        uploadLoading: true,
        loaded: 0,
        total: file.size,
        name: file.name,
        type: file.type,
        cancelSource,
      });
    });
    refreshView();
    addItem(file, cancelSource);
  }
  function onOpenPreview(file: NFile) {
    // 收集所有图片文件
    const images = fileRsp.list.filter(item => {
      return isImageFile(item.name, item.type);
    });
    setImageList(images);
    
    // 找到当前文件在图片列表中的索引
    const index = images.findIndex(item => item.id === file.id);
    setPreviewImageIndex(index);
    
    setPreviewConfig({
      visible: true,
      src: `/${serviceConfig.prefix}/upload/downloadFile?id=${file.id}`,
      scale: 1,
      naturalWidth: 0,
      naturalHeight: 0,
    });
    setPreviewRenderedSize({
      width: 0,
      height: 0,
    });
  }

  function handlePrevImage() {
    if (imageList.length === 0) return;
    const currentIndex = previewImageIndex;
    const newIndex = currentIndex > 0 ? currentIndex - 1 : imageList.length - 1;
    setPreviewImageIndex(newIndex);
    setPreviewConfig({
      ...previewConfig,
      src: `/${serviceConfig.prefix}/upload/downloadFile?id=${imageList[newIndex].id}`,
      // 保持当前的 naturalWidth 和 naturalHeight，避免图片瞬间变大
    });
    setPreviewRenderedSize({
      width: 0,
      height: 0,
    });
  }

  function handleNextImage() {
    if (imageList.length === 0) return;
    const currentIndex = previewImageIndex;
    const newIndex = currentIndex < imageList.length - 1 ? currentIndex + 1 : 0;
    setPreviewImageIndex(newIndex);
    setPreviewConfig({
      ...previewConfig,
      src: `/${serviceConfig.prefix}/upload/downloadFile?id=${imageList[newIndex].id}`,
      // 保持当前的 naturalWidth 和 naturalHeight，避免图片瞬间变大
    });
    setPreviewRenderedSize({
      width: 0,
      height: 0,
    });
  }
  function onClosePreview() {
    setPreviewConfig((prev) => ({
      ...prev,
      visible: false,
    }));
  }
  function onPreviewScaleChange(scale: number) {
    const nextScale = Math.min(
      MAX_PREVIEW_SCALE,
      Math.max(MIN_PREVIEW_SCALE, Number(scale.toFixed(3)))
    );
    setPreviewConfig((prev) => ({
      ...prev,
      scale: nextScale,
    }));
  }
  function onPreviewSliderChange(value: number | [number, number]) {
    if (Array.isArray(value)) {
      return;
    }
    onPreviewScaleChange(value);
  }
  function onPreviewWheel(event: React.WheelEvent<HTMLDivElement>) {
    event.preventDefault();
    const delta = event.deltaY > 0 ? -0.05 : 0.05;
    onPreviewScaleChange(previewConfig.scale + delta);
  }

  function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
    return new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((data) => {
        if (!data || data.size === 0) {
          reject(new Error("图片转换失败"));
          return;
        }
        resolve(data);
      }, "image/png");
    });
  }
  async function onCopyImage() {
    if (!previewConfig.src || !previewConfig.naturalWidth) {
      return;
    }
    try {
      if (!navigator.clipboard || !window.ClipboardItem) {
        throw new Error("当前浏览器不支持剪贴板写入");
      }
      // Safari 的手势状态不跨 await：ClipboardItem 必须在点击内同步创建，数据用未完成的 Promise 稍后填充
      const item = new ClipboardItem({ "image/png": renderPreviewToPng() });
      await navigator.clipboard.write([item]);
      message.success("已成功");
    } catch (error) {
      console.error(error);
      message.error("截图复制失败，可能由于跨域限制或浏览器不支持");
    }
  }
  async function renderPreviewToPng(): Promise<Blob> {
    if (!previewConfig.src) {
      throw new Error("empty src");
    }
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = previewConfig.src;
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
    });

    const canvas = document.createElement("canvas");
    const targetWidth =
      previewRenderedSize.width ||
      Math.round(previewConfig.naturalWidth * previewConfig.scale);
    const targetHeight =
      previewRenderedSize.height ||
      Math.round(previewConfig.naturalHeight * previewConfig.scale);
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(targetWidth * dpr));
    canvas.height = Math.max(1, Math.round(targetHeight * dpr));
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("无法创建 canvas 上下文");
    }
    ctx.scale(dpr, dpr);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

    return canvasToPngBlob(canvas);
  }
  async function onCopyFileImage(file: NFile) {
    try {
      const src = `/${serviceConfig.prefix}/upload/downloadFile?id=${file.id}`;
      await copyImageToClipboard(src);
      message.success("已复制图片到剪贴板");
    } catch (error) {
      console.error(error);
      message.error("复制图片失败，可能由于浏览器权限限制");
    }
  }
  /** 列表里的全部图片一次性按文件引用复制到剪贴板（由后台服务执行，仅 PC 端提供） */
  async function onAllCopy() {
    const ids = fileRsp.list
      .filter((item) => isImageFile(item.name, item.type))
      .map((item) => item.id);
    if (!ids.length) {
      message.info("没有可复制的图片");
      return;
    }
    setAllCopyLoading(true);
    try {
      const rsp = await SFile.copyFilesToClipboard(ids);
      if (rsp.success) {
        const lostCount = rsp.data?.lostNames?.length || 0;
        message.success(
          `已复制 ${rsp.data?.count ?? ids.length} 张图片，去目标窗口粘贴即可` +
            (lostCount ? `（${lostCount} 个文件已丢失，未复制）` : ""),
        );
      }
    } finally {
      setAllCopyLoading(false);
    }
  }
  async function copyImageToClipboard(src: string) {
    if (!navigator.clipboard || !window.ClipboardItem) {
      throw new Error("当前浏览器不支持剪贴板写入");
    }
    // Safari 的手势状态不跨 await：ClipboardItem 必须在点击内同步创建，数据用未完成的 Promise 稍后填充
    const item = new ClipboardItem({ "image/png": fileSrcToPngBlob(src) });
    await navigator.clipboard.write([item]);
  }
  async function fileSrcToPngBlob(src: string): Promise<Blob> {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = src;
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
    });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, img.naturalWidth || img.width);
    canvas.height = Math.max(1, img.naturalHeight || img.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("无法创建 canvas 上下文");
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvasToPngBlob(canvas);
  }

  async function getList() {
    const rsp = await SFile.getList();
    if (rsp.success) {
      setFileRsp(rsp);
    }
  }
  async function addItem(file: File, cancelSource?: CancelTokenSource) {
    const rsp = await SFile.addItem(file, (event) => {
      if (event.loaded !== event.total) {
        uploadConfigMapRef.current = produce(
          uploadConfigMapRef.current,
          (drafData) => {
            const fileConfig = drafData.get(file);
            // 行已被停止上传移除后不再跟进进度
            if (!fileConfig) {
              return;
            }
            fileConfig.loaded = event.loaded;
            fileConfig.total = event.total;
          }
        );
        refreshView();
      } else {
        uploadConfigMapRef.current = produce(
          uploadConfigMapRef.current,
          (drafData) => {
            const fileConfig = drafData.get(file);
            // 行已被停止上传移除后不再跟进进度
            if (!fileConfig) {
              return;
            }
            fileConfig.loaded = event.loaded;
            fileConfig.total = event.total;
            fileConfig.uploadLoading = false;
          }
        );
        setTimeout(() => {
          refreshView();
        }, 400);
      }
    }, cancelSource?.token);
    if (rsp.success) {
      setFileRsp(rsp);
    }
  }
};
export default PFile;
