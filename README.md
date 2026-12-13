# dsh-proxy-switch

在 DeepSeek Harness 的设置里，一键开关 HTTP 代理。地址自动从 Windows 系统代理预填，不用手抄端口。

> Turn DSH's outbound proxy on or off from Settings. The address is pre-filled from the Windows system proxy.
> DSH only reads proxy variables at launch, so the switch writes the file and tells you to restart.

---

## 它解决什么问题

「我明明开了代理，浏览器能上 GitHub，为什么 DSH 里的 git 连不上？」

因为「开了代理」有三种互不相干的形式：

| 机制 | 谁认它 |
|---|---|
| 操作系统的代理设置（WinINET / 系统代理） | 浏览器、多数图形程序 |
| `HTTP_PROXY` / `HTTPS_PROXY` 环境变量 | `git`、`node`、`npm`、`pip`、curl |
| TUN / 虚拟网卡 | 所有程序，无需配置 |

代理客户端的「全局代理」只设置第一种。浏览器读它，**命令行工具不读**。

DSH 自己在启动时通过 `process.loadEnvFile()` 读 `$DSH_HOME/.env`，并把环境变量传给
它拉起的 `git`、`gh`、bash 命令和 MCP 子进程。所以只要往那个文件里写两行，问题就解决了：

```ini
HTTP_PROXY=http://127.0.0.1:7890
HTTPS_PROXY=http://127.0.0.1:7890
```

本插件把这件事做成一个界面：开关、地址、当前状态、连通测试。

## 安装

需要 DSH Desktop `>= 0.2.1-rc.1`（在 0.2.2-rc.5 上验证过）。

**本地目录**：把本仓库拷到本机，DSH → 插件 → **添加插件** → 选择本地目录 → 选中仓库根目录。

**Git 仓库**：DSH → 插件 → 添加插件 → Git 仓库 → 填本仓库地址。

装完按 `Ctrl+R` 刷新页面，**设置 → 网络代理** 会出现。

## 使用

打开设置里的「网络代理」：

- **地址**：第一次打开时自动填入系统代理，标注来源（系统代理 / 配置文件 / 默认值）
- **开启 / 关闭**：写入或移除 `$DSH_HOME/.env` 里的两行
- **测试连通**：用当前地址起一个 `git` 子进程访问 github.com，等价于重启后的效果；不写任何配置
- **状态区**：分别显示「配置文件里写的」和「当前进程实际带着的」，不一致时提示需要重启

改完必须**完全退出 DSH 再启动**（托盘图标也要退）。DSH 只在启动时读环境变量，插件无法让运行中的进程换代理。

## 实现要点

| 点 | 做法 |
|---|---|
| 文件 | `$DSH_HOME/.env`（默认 `~/.dsh/.env`） |
| 写入范围 | 只增删 `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY` 三行，其它内容逐字保留 |
| 原子性 | 写临时文件后 `rename` 覆盖，避免写一半 |
| 编码 | UTF-8 无 BOM（带 BOM 会让第一个键名变成 `\ufeffHTTP_PROXY`） |
| 预填来源 | 读注册表 `HKCU\...\Internet Settings` 的 `ProxyServer`，支持 `host:port` 和 `http=…;https=…` 两种写法 |
| 地址校验 | 只接受 `http://host:port`；`socks5://` 直接拒绝（DSH 不支持 SOCKS） |
| 接口 | `GET /dsh-proxy-api` 状态、`POST {op:'save'|'test'}`；仅接受本机回环访问 |

## 限制

- **必须重启**：DSH 只在启动时读环境变量。
- **不支持 `socks5://`**：DSH 会拒绝并在启动时跳过该变量，请填客户端的 HTTP 端口。
- **端口会变**：代理客户端重启后本地端口可能变化。重新打开面板即可看到新的预填值。
- **代理关掉时要撤掉配置**：否则 git / npm 会连一个没人监听的端口，比直连还慢。
- 只影响 DSH 及其子进程，不改系统设置、不写全局环境变量。

## 开发

```sh
npm test        # 20 项：开→关→开、其它行逐字不变、socks 被拒、ProxyServer 解析、接口分支、双语字典键一致
```

结构：

```
index.js      Host 半边：读写 .env、/dsh-proxy-api
client.js     Client 半边：settings.section 面板
cordis.patch.yml  插件行与默认地址
locale/       中英文文案
docs/DETAIL.md    DSH 插件详情页
```

## 许可

MIT
