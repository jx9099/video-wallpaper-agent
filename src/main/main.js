const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn, spawnSync } = require('child_process');

// 解析 ffmpeg 路径：打包后从 resources 取，开发时从 @ffmpeg-installer 取，最后回退系统 PATH
function resolveFfmpeg() {
  const candidates = [
    path.join(process.resourcesPath, 'ffmpeg', 'ffmpeg.exe'),
    path.join(__dirname, '../../node_modules/@ffmpeg-installer/win32-x64/ffmpeg.exe'),
    'ffmpeg'
  ];
  for (const c of candidates) {
    try { if (fs.existsSync(c)) return c; } catch (e) {}
  }
  return 'ffmpeg';
}
const FFMPEG = resolveFfmpeg();

let win = null;
let currentProcess = null;

function createWindow() {
  win = new BrowserWindow({
    width: 860,
    height: 720,
    title: '视频壁纸生成器',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  win.loadFile(path.join(__dirname, '../renderer/index.html'));
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ── 视频相关 ─────────────────────────────────────────────────────────────

// 选择视频文件
ipcMain.handle('video:select', async () => {
  const result = await dialog.showOpenDialog(win, {
    title: '选择视频',
    filters: [
      { name: '视频文件', extensions: ['mp4', 'mov', 'mkv', 'webm', 'avi', 'flv'] }
    ],
    properties: ['openFile']
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return { path: result.filePaths[0], duration: probeDuration(result.filePaths[0]) };
});

// 用 ffmpeg -i 解析视频时长（从 stderr 输出中提取 Duration）
function probeDuration(filePath) {
  try {
    const r = spawnSync(FFMPEG, ['-i', filePath], { encoding: 'utf8', windowsHide: true });
    const match = (r.stderr || '').match(/Duration:\s*(\d+):(\d+):(\d+\.?\d*)/);
    if (!match) return null;
    const h = parseInt(match[1], 10), m = parseInt(match[2], 10), s = parseFloat(match[3]);
    return Math.round(h * 3600 + m * 60 + s);
  } catch (e) {
    return null;
  }
}

// 生成壁纸
ipcMain.handle('video:generate', async (event, options) => {
  const { inputPath, startSec, durationSec, resolution, format } = options;
  const outDir = path.join(path.dirname(inputPath), 'wallpaper-output');
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

  const ext = format === 'gif' ? 'gif' : (format === 'mp4' ? 'mp4' : 'webm');
  const outPath = path.join(outDir, `wallpaper-${Date.now()}.${ext}`);

  const args = ['-y', '-ss', String(startSec), '-i', inputPath, '-t', String(durationSec)];
  if (format === 'gif') {
    // GIF：fps 限制 + 调色板优化（默认 15fps）
    args.push('-vf', (resolution !== 'original' ? `scale=${resolution},` : '') + 'fps=15,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse', '-loop', '0');
  } else {
    if (resolution !== 'original') {
      args.push('-vf', `scale=${resolution}`);
    }
    if (format === 'webm') {
      args.push('-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '34', '-an', '-loop', '1');
    } else {
      args.push('-c:v', 'libx264', '-preset', 'fast', '-crf', '23', '-an', '-loop', '1', '-pix_fmt', 'yuv420p');
    }
  }
  args.push('-progress', 'pipe:1', '-nostats', outPath);

  return new Promise((resolve) => {
    currentProcess = spawn(FFMPEG, args, { windowsHide: true });
    let lastMs = 0;

    currentProcess.stdout.on('data', (chunk) => {
      const text = chunk.toString();
      const m = text.match(/out_time_ms=(\d+)/);
      if (m) {
        lastMs = parseInt(m[1], 10);
        const totalMs = durationSec * 1000000;
        const pct = Math.min(100, Math.round((lastMs / totalMs) * 100));
        event.sender.send('video:progress', pct);
      }
    });

    currentProcess.stderr.on('data', () => {});

    currentProcess.on('close', (code) => {
      currentProcess = null;
      resolve({ ok: code === 0, outPath, code });
    });

    currentProcess.on('error', (err) => {
      currentProcess = null;
      resolve({ ok: false, error: err.message });
    });
  });
});

// 取消生成
ipcMain.handle('video:cancel', () => {
  if (currentProcess) {
    currentProcess.kill();
    currentProcess = null;
  }
  return true;
});

// ── Lively Wallpaper 集成 ─────────────────────────────────────────────────

// 检测 Lively：exe 安装版返回路径，商店版返回 AUMID
function detectLively() {
  // 1. exe 安装版常见路径
  const candidates = [
    path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Lively Wallpaper', 'Lively.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Lively Wallpaper', 'Lively.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Lively Wallpaper', 'Lively.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Lively Wallpaper', 'Lively.exe')
  ];
  for (const c of candidates) {
    try { if (fs.existsSync(c)) return c; } catch (e) {}
  }
  // 2. 微软商店版（Appx 包）：直接启动 exe 会被拒绝访问，改用 AUMID 激活
  try {
    const r = spawnSync('powershell', [
      '-NoProfile', '-Command', '((Get-StartApps | Where-Object { $_.Name -match \"Lively\" } | Select-Object -First 1).AppID)'
    ], { encoding: 'utf8', windowsHide: true, timeout: 10000 });
    const aumid = (r.stdout || '').trim().split(/\r?\n/)[0];
    if (aumid) return { store: true, aumid };
  } catch (e) {}
  // 3. 注册表卸载项查询（覆盖自定义安装路径）
  try {
    const r = spawnSync('reg', [
      'query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall', '/s', '/f', 'Lively', '/d'
    ], { encoding: 'utf8', windowsHide: true, timeout: 8000 });
    const match = (r.stdout || '').match(/InstallLocation\s+REG_SZ\s+(.+)/);
    if (match) {
      const p = path.join(match[1].trim(), 'Lively.exe');
      if (fs.existsSync(p)) return p;
    }
  } catch (e) {}
  return null;
}

ipcMain.handle('wallpaper:detect', () => {
  const info = detectLively();
  return { installed: !!info, info };
});

// 设置壁纸：exe 版走 CLI 一键设置；商店版启动 Lively 并定位文件（半自动）
ipcMain.handle('wallpaper:set', async (event, filePath) => {
  const info = detectLively();
  if (!info) return { ok: false, error: '未检测到 Lively Wallpaper' };

  if (info.store) {
    // 商店版：打开 Lively 主界面 + 资源管理器中定位壁纸文件
    try {
      spawn('explorer.exe', ['shell:AppsFolder\\' + info.aumid], { windowsHide: true, detached: true }).unref();
      spawn('explorer.exe', ['/select,' + filePath], { windowsHide: true, detached: true }).unref();
      return { ok: true, store: true, aumid: info.aumid };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }

  // exe 版：CLI 一键设置
  return new Promise((resolve) => {
    const p = spawn(info, ['--set-wallpaper', filePath], { windowsHide: true });
    p.on('close', (code) => resolve({ ok: code === 0, code }));
    p.on('error', (err) => resolve({ ok: false, error: err.message }));
    setTimeout(() => resolve({ ok: true, code: 0 }), 10000); // Lively 可能驻留，10 秒兜底
  });
});

// 打开输出文件夹
ipcMain.handle('shell:openFolder', (event, dirPath) => {
  shell.openPath(dirPath);
  return true;
});