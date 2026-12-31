// 渲染进程与透明 Electron 外壳之间的唯一安全桥 (desktop/preload.cjs)
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hagemiDesktop', {
  setInteractive: value => ipcRenderer.send('hagemi:interactive', !!value),
  setFocus: value => ipcRenderer.send('hagemi:focus', !!value),
  setHidden: value => ipcRenderer.send('hagemi:hidden', !!value),
  setLabels: labels => ipcRenderer.send('hagemi:labels', labels && typeof labels === 'object' ? labels : {}),
  quit: () => ipcRenderer.send('hagemi:quit'),
  stopWinWatch: () => ipcRenderer.send('hagemi:stop-win-watch'),
  capture: opts => ipcRenderer.invoke('hagemi:capture', opts && typeof opts === 'object' ? opts : {}),
  shortcut: () => ipcRenderer.invoke('hagemi:shortcut'),
  onCursor: callback => ipcRenderer.on('hagemi:cursor', (_event, point) => callback(point)),
  onCommand: callback => ipcRenderer.on('hagemi:command', (_event, name) => callback(name)),
  onDisplay: callback => ipcRenderer.on('hagemi:display', (_event, id) => callback(id)),
  onMouseButton: callback => ipcRenderer.on('hagemi:mouse-button', (_event, btn) => callback(btn)),
  onForeground: callback => ipcRenderer.on('hagemi:foreground', (_event, info) => callback(info)),
  setChatAnchor: pos => ipcRenderer.send('hagemi:chat-anchor', pos && typeof pos === 'object' ? pos : {}),
  chatClose: () => ipcRenderer.send('hagemi:chat-close'),
  chatDrag: delta => ipcRenderer.send('hagemi:chat-drag', delta && typeof delta === 'object' ? delta : {}),
  chatDragEnd: () => ipcRenderer.send('hagemi:chat-drag-end'),
  chatSetRecording: value => ipcRenderer.send('hagemi:chat-recording', !!value),
  onChatOpen: callback => ipcRenderer.on('hagemi:chat-open', () => callback()),
  onChatSavedAnchor: callback => ipcRenderer.on('hagemi:chat-saved-anchor', (_event, pos) => callback(pos)),
});
