import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import { RPC_METHODS, type JarvisBridge } from '../shared/api'
import type { MainEvent } from '../shared/types'

const allowed = new Set<string>(RPC_METHODS)

const bridge: JarvisBridge = {
  call: (method, ...args) => {
    if (!allowed.has(method)) return Promise.reject(new Error(`Unknown method ${method}`))
    return ipcRenderer.invoke('rpc', method, args)
  },
  on: (listener) => {
    const fn = (_e: IpcRendererEvent, payload: MainEvent) => listener(payload)
    ipcRenderer.on('event', fn)
    return () => ipcRenderer.removeListener('event', fn)
  },
  // The path comes from the real File object the user dropped or picked; registering it with the main
  // process is what lets JARVIS read that one file (a page cannot forge a File for an arbitrary path).
  pathForFile: (file) => {
    const path = webUtils.getPathForFile(file)
    if (path) ipcRenderer.sendSync('grant-file', path)
    return path
  }
}

contextBridge.exposeInMainWorld('jarvis', bridge)
