import { spawn } from 'node:child_process'
import { win32 } from 'node:path'
export type { Vault } from './vault'

type Operation = 'open' | 'copy' | 'notify'

// Only fixed programs and scripts are arguments. Pass the URL or alert text over stdin.
const appleRead =
  'ObjC.import("Foundation");const payload=ObjC.unwrap($.NSString.alloc.initWithDataEncoding($.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile,$.NSUTF8StringEncoding));'
const windowsRead =
  '[Console]::InputEncoding = [Text.Encoding]::UTF8; $ErrorActionPreference="Stop"; $text=[Console]::In.ReadToEnd(); '
export function desktopCommand(op: Operation, platform = process.platform): [string, string[]] {
  if (platform === 'win32') {
    const dir = win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32')
    const task = {
      open: 'Start-Process -FilePath $text',
      copy: 'Add-Type -AssemblyName System.Windows.Forms; [Windows.Forms.Clipboard]::SetText($text)',
      notify:
        'Add-Type -AssemblyName System.Windows.Forms; Add-Type -AssemblyName System.Drawing; $n=New-Object Windows.Forms.NotifyIcon; try {$n.Icon=[Drawing.SystemIcons]::Information; $n.Visible=$true; $n.ShowBalloonTip(4000,"Crypto Assistant",$text,[Windows.Forms.ToolTipIcon]::Info); Start-Sleep -Seconds 5} finally {$n.Dispose()}',
    }
    return [
      win32.join(dir, 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-STA', '-Command', windowsRead + task[op]],
    ]
  }
  if (platform === 'darwin') {
    if (op === 'copy') return ['/usr/bin/pbcopy', []]
    return [
      '/usr/bin/osascript',
      [
        '-l',
        'JavaScript',
        '-e',
        appleRead +
          (op === 'open'
            ? 'ObjC.import("AppKit");if(!$.NSWorkspace.sharedWorkspace.openURL($.NSURL.URLWithString(payload)))throw Error("open")'
            : 'const app=Application.currentApplication();app.includeStandardAdditions=true;app.displayNotification(payload,{withTitle:"币圈助手"})'),
      ],
    ]
  }
  if (platform === 'linux') {
    if (op === 'open') return ['/usr/bin/xdg-open', []]
    if (op === 'copy') return ['/usr/bin/xclip', ['-selection', 'clipboard']]
    return ['/usr/bin/notify-send', ['币圈助手']]
  }
  throw Error('当前系统不支持此桌面操作')
}

export function loginURL(value: string) {
  if (typeof value !== 'string' || /[\r\n\0]/.test(value)) throw Error('登录链接无效')
  const url = new URL(value)
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.hash ||
    !url.hostname ||
    url.href !== value
  )
    throw Error('登录链接无效')
  return url.href
}

async function desktop(op: Operation, input: string) {
  const [exe, args] = desktopCommand(op)
  const payload = op === 'notify' ? input : loginURL(input)
  const cmdArgs = process.platform === 'linux' && op !== 'copy' ? [...args, payload] : args
  await new Promise<void>((resolve, reject) => {
    const child = spawn(exe, cmdArgs, {
      stdio: ['pipe', 'ignore', 'ignore'],
      timeout: 15000,
      windowsHide: true,
      shell: false,
    })
    child.once('error', reject)
    child.once('close', (code) => (code === 0 ? resolve() : reject(Error('未完成桌面操作'))))
    child.stdin.once('error', reject)
    if (process.platform === 'linux' && op !== 'copy') child.stdin.end()
    else child.stdin.end(payload, 'utf8')
  })
}

export async function launch(url: string) {
  await desktop('open', url).catch(() => {
    throw Error('未能打开浏览器，请改用「复制登录链接」')
  })
}

export async function copyLogin(url: string) {
  await desktop('copy', url).catch(() => {
    throw Error('未能写入剪贴板，请重试或直接在浏览器打开')
  })
}

export function notify(text: string) {
  void desktop('notify', text).catch(() => {})
}
