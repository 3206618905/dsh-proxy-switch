# 网络代理开关

在「设置 → 网络代理」（English: Settings → Network proxy）里，把 DSH 的代理写进 `$DSH_HOME/.env`，或从里面移除。

## 为什么需要它

DSH 不读 Windows 的「系统代理」。浏览器能打开 GitHub、`git` 却卡死，是因为浏览器看系统代理设置，而 `git`、`node`、`npm` 这些进程只看环境变量。

DSH 在**启动时**通过 `process.loadEnvFile()` 读取 `$DSH_HOME/.env`，所以把这两行写进去，DSH 自己和它拉起的 `git` / `gh` / bash 命令 / MCP 子进程都会走代理：

```ini
HTTP_PROXY=http://127.0.0.1:7890
HTTPS_PROXY=http://127.0.0.1:7890
```

## 用法

1. 打开 设置 → 网络代理。地址框会自动预填：
   - 配置文件里已经有代理时，用文件里的值；
   - 否则读注册表 `HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings` 的 `ProxyServer`，用它建议的端口（例如 `127.0.0.1:7890`），并标明「已按 Windows 系统代理预填」；
   - 读不到系统代理时，用插件配置里的默认地址，并标明这是默认值。
   无论哪种预填都可以直接改。
2. 填入代理客户端给出的**HTTP 端口**（不是 SOCKS 端口），点「开启」。文件会立刻写好（内容没有变化时不写），但当前进程还没生效。
3. 退出 DSH 并重新启动。面板上的「本进程已加载的代理」会从「（无）」变成你填的地址。
4. 不需要时点「关闭」，重启后恢复直连。

面板上的「配置文件」一行会显示实际改的是哪个文件（例如 `E:\dsh\.env`），文件还不存在时也会注明。

「测试连通」会用当前地址起一个 `git ls-remote` 子进程访问 github.com（20 秒超时），只验证这个地址能不能用，不会写入任何配置。

## 地址是怎么被建议出来的

- 注册表 `ProxyServer` 可能是单条 `host:port`，也可能是 `http=host:port;https=host:port;socks=host:port` 这种按协议分开的形式：优先取 `https=`，其次 `http=`，再补成 `http://host:port`。
- 只有 `socks=` / `socks5://` 时**不会**预填 —— DSH 用不了 SOCKS 地址。
- 读注册表用 `reg query` 子进程，3 秒超时；非 Windows、读取失败或值不存在时只是不预填，状态里其它字段照常返回。

## 只改受管行

插件只删除/追加受管的 `HTTP_PROXY`、`HTTPS_PROXY` 两行（同时清理遗留的 `ALL_PROXY`），文件里其它内容 —— 注释、空行、API key、行尾风格（CRLF/LF）—— 逐字保留。写入时先生成同目录临时文件再替换，中途失败不会留下半截 `.env`。

如果原文件的最后一行没有换行符，开启时会先补一个换行，否则追加的两行会和最后一行粘在一起；这是为了让 `.env` 仍能被正常解析。

## 界面文案与配色

- 面板文字来自 `locale/zh.json`、`locale/en.json` 的 `ui` 字典，由 Host 的 `/dsh-proxy-locale` 提供，再通过 DSH 的 locale 服务按当前界面语言渲染；切换语言不需要刷新页面。
- 颜色全部取宿主主题变量 `--dsw-alias-*`，跟随浅色/深色主题。

## 限制

- **不支持 SOCKS 代理**：`socks://`、`socks5://` 都会被拒绝（DSH 启动时也会跳过该变量）。请填 HTTP 端口。
- **必须重启**：DSH 只在启动时读环境变量，插件无法让正在运行的进程换代理，面板也不会声称「立即生效」。
- **自动预填只针对 Windows**：其它平台请手动填写。
- **端口会变**：代理客户端重启后本地端口可能变化，表现为「之前好好的，现在又连不上」，回来改这里的地址即可。
