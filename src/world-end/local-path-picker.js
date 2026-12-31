/**
 * 本地原生文件 / 文件夹选择器 (src/world-end/local-path-picker.js)
 *
 * 仅供 127.0.0.1 本机管理员控制台使用，解决浏览器 <input type="file"> 无法返回真实绝对路径的限制：
 * - Windows：调用系统自带 System.Windows.Forms (零编译/零第三方依赖/TopMost 置顶防被浏览器遮挡)
 * - macOS：osascript choose folder / choose file
 * - Linux：依次尝试 zenity / kdialog
 * - 所有动态参数均经环境变量透传（绝不向脚本拼接用户输入，杜绝命令注入）
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let pickingInFlight = false;

const FILTER_MAP = Object.freeze({
  moect: 'Moect 聊天导出 (*.json;*.jsonl)|*.json;*.jsonl|所有文件 (*.*)|*.*',
  x_archive: 'X Archive (tweets.js;*.js;*.json)|tweets.js;*.js;*.json|所有文件 (*.*)|*.*',
  any: '所有文件 (*.*)|*.*',
});

/**
 * 从选中的文件夹名或文件名智能提炼简短「源名称」：
 * - "挚友_wxid_abc123_2027-01-01_01-39-22" -> "挚友"
 * - "挚友_5603f196.json" -> "挚友"
 */
export function deriveFriendlySourceLabel(selectedPath) {
  const clean = String(selectedPath || '').trim().replace(/[\\/]+$/, '');
  if (!clean) return '';
  let base = path.basename(clean);
  base = base.replace(/\.(?:jsonl|json|js)$/i, '');
  base = base.replace(/_wxid_[a-z0-9_-]+.*$/i, '');
  base = base.replace(/_\d{4}-\d{2}-\d{2}(?:[_-]\d{2}-\d{2}-\d{2})?$/i, '');
  base = base.replace(/_[0-9a-f]{8}$/i, '');
  base = base.trim();
  return (base || path.basename(clean)).slice(0, 32);
}

function resolveInitialDir(initialPath, filterKey) {
  const raw = String(initialPath || '').trim();
  if (raw) {
    try {
      const abs = path.resolve(raw);
      if (fs.existsSync(abs)) {
        const st = fs.statSync(abs);
        return st.isDirectory() ? abs : path.dirname(abs);
      }
      const parent = path.dirname(abs);
      if (parent && fs.existsSync(parent) && fs.statSync(parent).isDirectory()) return parent;
    } catch {}
  }
  if (filterKey === 'moect') {
    const moectDefault = path.join(os.homedir(), 'Documents', 'Moect', 'exports');
    try {
      if (fs.existsSync(moectDefault) && fs.statSync(moectDefault).isDirectory()) return moectDefault;
    } catch {}
  }
  return '';
}

function buildWinFolderScript() {
  return [
    '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
    'Add-Type -AssemblyName System.Windows.Forms',
    '[System.Windows.Forms.Application]::EnableVisualStyles()',
    '$owner = New-Object System.Windows.Forms.Form',
    '$owner.TopMost = $true',
    '$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen',
    '$owner.ShowInTaskbar = $false',
    '$owner.Opacity = 0',
    '$owner.Width = 1',
    '$owner.Height = 1',
    '$dlg = New-Object System.Windows.Forms.FolderBrowserDialog',
    '$dlg.Description = $env:AYL_PICK_TITLE',
    '$dlg.ShowNewFolderButton = $false',
    'if ($env:AYL_PICK_INIT_DIR -and (Test-Path -LiteralPath $env:AYL_PICK_INIT_DIR)) {',
    '  $dlg.SelectedPath = $env:AYL_PICK_INIT_DIR',
    '}',
    'try {',
    '  $owner.Show()',
    '  $owner.Activate()',
    '  $res = $dlg.ShowDialog($owner)',
    '  if ($res -eq [System.Windows.Forms.DialogResult]::OK -and $dlg.SelectedPath) {',
    '    [Console]::Out.Write($dlg.SelectedPath)',
    '  }',
    '} finally {',
    '  $dlg.Dispose()',
    '  $owner.Close()',
    '  $owner.Dispose()',
    '}',
  ].join('\n');
}

function buildWinFileScript() {
  return [
    '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
    'Add-Type -AssemblyName System.Windows.Forms',
    '[System.Windows.Forms.Application]::EnableVisualStyles()',
    '$owner = New-Object System.Windows.Forms.Form',
    '$owner.TopMost = $true',
    '$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen',
    '$owner.ShowInTaskbar = $false',
    '$owner.Opacity = 0',
    '$owner.Width = 1',
    '$owner.Height = 1',
    '$dlg = New-Object System.Windows.Forms.OpenFileDialog',
    '$dlg.Title = $env:AYL_PICK_TITLE',
    '$dlg.Filter = $env:AYL_PICK_FILTER',
    '$dlg.CheckFileExists = $true',
    '$dlg.Multiselect = $false',
    'if ($env:AYL_PICK_INIT_DIR -and (Test-Path -LiteralPath $env:AYL_PICK_INIT_DIR)) {',
    '  $dlg.InitialDirectory = $env:AYL_PICK_INIT_DIR',
    '}',
    'try {',
    '  $owner.Show()',
    '  $owner.Activate()',
    '  $res = $dlg.ShowDialog($owner)',
    '  if ($res -eq [System.Windows.Forms.DialogResult]::OK -and $dlg.FileName) {',
    '    [Console]::Out.Write($dlg.FileName)',
    '  }',
    '} finally {',
    '  $dlg.Dispose()',
    '  $owner.Close()',
    '  $owner.Dispose()',
    '}',
  ].join('\n');
}

function execFileAsync(cmd, args, options) {
  return new Promise((resolve) => {
    execFile(cmd, args, options, (err, stdout, stderr) => {
      resolve({ err, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

export async function pickLocalPath({
  mode = 'folder',
  filter = 'moect',
  title = '',
  initialPath = '',
} = {}) {
  if (pickingInFlight) {
    return { ok: false, busy: true, error: '系统选择窗口已打开，请先在弹窗中完成或取消当前选择' };
  }
  const effMode = mode === 'file' ? 'file' : 'folder';
  const effFilter = Object.prototype.hasOwnProperty.call(FILTER_MAP, filter) ? filter : 'moect';
  const effTitle = String(title || '').trim().slice(0, 80)
    || (effMode === 'folder' ? '请选择单份聊天记录的导出文件夹' : '请选择导出文件');
  const initDir = resolveInitialDir(initialPath, effFilter);

  pickingInFlight = true;
  try {
    const plat = process.platform;
    let selected = '';

    if (plat === 'win32') {
      const script = effMode === 'file' ? buildWinFileScript() : buildWinFolderScript();
      const encoded = Buffer.from(script, 'utf16le').toString('base64');
      const { err, stdout, stderr } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-STA', '-EncodedCommand', encoded],
        {
          windowsHide: true,
          timeout: 120_000,
          maxBuffer: 1024 * 1024,
          env: {
            ...process.env,
            AYL_PICK_TITLE: effTitle,
            AYL_PICK_INIT_DIR: initDir,
            AYL_PICK_FILTER: FILTER_MAP[effFilter],
          },
        },
      );
      if (err && !stdout.trim()) {
        return { ok: false, error: `打开系统选择器失败：${(stderr || err.message || '未知错误').trim().slice(0, 140)}` };
      }
      selected = stdout.trim();
    } else if (plat === 'darwin') {
      const osaScript = effMode === 'file'
        ? 'POSIX path of (choose file with prompt (system attribute "AYL_PICK_TITLE"))'
        : 'POSIX path of (choose folder with prompt (system attribute "AYL_PICK_TITLE"))';
      const { err, stdout } = await execFileAsync('osascript', ['-e', osaScript], {
        timeout: 120_000,
        env: { ...process.env, AYL_PICK_TITLE: effTitle },
      });
      if (err) {
        return { ok: true, canceled: true, path: '', suggestedLabel: '' };
      }
      selected = stdout.trim().replace(/\/$/, '');
    } else {
      const zArgs = effMode === 'file'
        ? ['--file-selection', `--title=${effTitle}`]
        : ['--file-selection', '--directory', `--title=${effTitle}`];
      const r1 = await execFileAsync('zenity', zArgs, { timeout: 120_000 });
      if (!r1.err && r1.stdout.trim()) {
        selected = r1.stdout.trim();
      } else if (r1.err && r1.err.code === 'ENOENT') {
        const kArgs = effMode === 'file'
          ? ['--getopenfilename', initDir || os.homedir()]
          : ['--getexistingdirectory', initDir || os.homedir()];
        const r2 = await execFileAsync('kdialog', kArgs, { timeout: 120_000 });
        if (r2.err && r2.err.code === 'ENOENT') {
          return { ok: false, error: '当前 Linux 环境未安装 zenity/kdialog，请直接手动粘贴绝对路径' };
        }
        selected = r2.stdout.trim();
      } else {
        return { ok: true, canceled: true, path: '', suggestedLabel: '' };
      }
    }

    if (!selected) {
      return { ok: true, canceled: true, path: '', suggestedLabel: '' };
    }
    return {
      ok: true,
      canceled: false,
      path: selected,
      suggestedLabel: deriveFriendlySourceLabel(selected),
    };
  } finally {
    pickingInFlight = false;
  }
}
