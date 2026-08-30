const $ = (id) => document.getElementById(id);

let selectedVideo = null;
let lastOutputPath = null;
let livelyInstalled = false;

// 选择视频
$('btn-select').addEventListener('click', async () => {
  const result = await window.api.selectVideo();
  if (!result) return;
  selectedVideo = result;
  $('file-name').textContent = result.path.split(/[\\/]/).pop();
  if (result.duration) {
    $('file-duration').textContent = `时长 ${result.duration} 秒`;
  } else {
    $('file-duration').textContent = '（无法解析时长）';
  }
  $('error').classList.add('hidden');
});

// 生成
$('btn-generate').addEventListener('click', async () => {
  if (!selectedVideo) {
    showError('请先选择视频文件');
    return;
  }
  const startSec = parseInt($('input-start').value, 10) || 0;
  const durationSec = parseInt($('input-duration').value, 10) || 10;
  if (selectedVideo.duration && startSec + durationSec > selectedVideo.duration) {
    showError(`片段超出视频时长（${selectedVideo.duration} 秒）`);
    return;
  }

  setBusy(true);
  $('status').textContent = '正在生成…';
  $('error').classList.add('hidden');
  $('progress-bar').style.width = '0%';
  $('result-card').classList.add('hidden');

  const result = await window.api.generate({
    inputPath: selectedVideo.path,
    startSec,
    durationSec,
    resolution: $('select-resolution').value,
    format: $('select-format').value
  });

  if (result.ok) {
    $('status').textContent = '完成！';
    $('progress-bar').style.width = '100%';
    lastOutputPath = result.outPath;
    const preview = $('preview');
    preview.src = 'file:///' + result.outPath.replace(/\\/g, '/');
    $('result-card').classList.remove('hidden');
    await checkLively();
  } else {
    $('status').textContent = '生成失败';
    showError(result.error || `ffmpeg 退出码 ${result.code}`);
  }
  setBusy(false);
});

// 检测 Lively 是否可用
async function checkLively() {
  const info = await window.api.detectLively();
  livelyInstalled = info.installed;
  const btn = $('btn-set-wallpaper');
  const statusEl = $('wallpaper-status');
  if (info.installed) {
    btn.classList.remove('hidden');
    statusEl.textContent = '';
  } else {
    btn.classList.add('hidden');
    statusEl.textContent = '未检测到 Lively Wallpaper，可在微软商店搜索安装后使用一键设置';
  }
}

// 一键设为壁纸
$('btn-set-wallpaper').addEventListener('click', async () => {
  if (!lastOutputPath || !livelyInstalled) return;
  const btn = $('btn-set-wallpaper');
  const statusEl = $('wallpaper-status');
  btn.disabled = true;
  statusEl.textContent = '正在启动 Lively…';
  const result = await window.api.setWallpaper(lastOutputPath);
  if (result.ok) {
    if (result.store) {
      statusEl.textContent = '✅ Lively 已打开，壁纸文件已定位——把文件拖进 Lively 窗口即可应用';
    } else {
      statusEl.textContent = '✅ 已设为桌面壁纸！';
    }
  } else {
    statusEl.textContent = '设置失败：' + (result.error || '请确认 Lively 正在运行');
  }
  btn.disabled = false;
});

// 取消
$('btn-cancel').addEventListener('click', async () => {
  await window.api.cancel();
  $('status').textContent = '已取消';
});

// 打开输出文件夹
$('btn-open-folder').addEventListener('click', () => {
  if (lastOutputPath) {
    window.api.openFolder(lastOutputPath.replace(/[\\/][^\\/]*$/, ''));
  }
});

// 再来一张
$('btn-again').addEventListener('click', () => {
  $('result-card').classList.add('hidden');
  $('progress-bar').style.width = '0%';
  $('status').textContent = '等待开始';
});

// 进度回调
window.api.onProgress((pct) => {
  $('progress-bar').style.width = pct + '%';
  $('status').textContent = `正在生成… ${pct}%`;
});

function setBusy(busy) {
  $('btn-generate').disabled = busy;
  $('btn-select').disabled = busy;
  $('btn-cancel').disabled = !busy;
}

function showError(msg) {
  $('error').textContent = msg;
  $('error').classList.remove('hidden');
}