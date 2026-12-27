const { ipcRenderer, contextBridge, webUtils } = require("electron");
contextBridge.exposeInMainWorld("api", {
  commit: (batch) => ipcRenderer.sendSync("commit", batch),
  call: (op, id, a) => {
    if (op === "new" && a.file) a.file = webUtils.getPathForFile(a.file);
    return ipcRenderer.invoke("call", op, id, a);
  },
  watch: (f) => ipcRenderer.on("progress", (_, data) => f(data)),
});
