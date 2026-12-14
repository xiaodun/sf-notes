import NRsp from '@/common/namespace/NRsp';
import NFile from './NFile';
import request from '@/utils/request';
import serviceConfig from '@/../service/app/config.json';
import { CancelToken } from 'axios';

namespace SFile {
  export async function getList(): Promise<NRsp<NFile>> {
    return request({
      url: '/upload/getFileList',
    });
  }
  export async function addItem(
    file: File,
    onUploadProgress: (
      progressEvent: ProgressEvent<EventTarget>,
    ) => void,
    cancelToken?: CancelToken,
  ): Promise<NRsp> {
    const formData = new FormData();
    formData.append('file', file);
    return request({
      url: '/upload/addFile',
      method: 'post',
      data: formData,
      onUploadProgress,
      cancelToken,
    });
  }
  export async function delItem(id: string): Promise<NRsp> {
    return request({
      url: '/upload/delFile',
      params: { id },
    });
  }
  /** 以文件引用复制到剪贴板（等同 Finder / 资源管理器里选中文件按复制键），由后台服务在其所在电脑上执行 */
  export async function copyFilesToClipboard(
    ids: string[],
  ): Promise<NRsp<{ count: number; lostNames: string[] }>> {
    return request({
      url: '/upload/copyFiles',
      method: 'post',
      data: { ids },
    });
  }
  /** 后台服务当前这一个进程的标识 */
  export async function getServiceId(): Promise<NRsp<string>> {
    return request({
      url: '/baseService/getServiceId',
    });
  }
  /**
   * 浏览器是不是就开在后台服务所在的那台电脑上。
   * 同源取到的服务标识要和浏览器回环地址上取到的一致才算同一台，
   * 否则对方电脑上恰好也跑着一份服务时会被误判。
   */
  export async function isServiceOnThisMachine(): Promise<boolean> {
    const rsp = await getServiceId();
    if (!rsp.success || !rsp.data) {
      return false;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3000);
    try {
      // 其它电脑上这个地址没有服务，直接连接失败
      const res = await window.fetch(
        `http://127.0.0.1:${serviceConfig.port}/${serviceConfig.prefix}/baseService/getServiceId`,
        { signal: controller.signal },
      );
      if (!res.ok) {
        return false;
      }
      const loopbackRsp = (await res.json()) as NRsp<string>;
      return loopbackRsp.data === rsp.data;
    } catch (error) {
      return false;
    } finally {
      window.clearTimeout(timer);
    }
  }
  export function getDownloadUrl(id: string): string {
    return `/${serviceConfig.prefix}/upload/downloadFile?id=${encodeURIComponent(id)}`;
  }
  export async function downloadItem(id: string): Promise<Blob> {
    return request({
      url: '/upload/downloadFile',
      responseType: 'blob',
      params: { id },
    });
  }
}
export default SFile;
