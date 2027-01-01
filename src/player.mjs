import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

let activePlayerProc = null;
let cachedLinuxPlayer = undefined;

function detectLinuxPlayer() {
  if (cachedLinuxPlayer !== undefined) return cachedLinuxPlayer;
  const candidates = [
    { bin: 'ffplay', args: (f) => ['-nodisp', '-autoexit', '-loglevel', 'quiet', f] },
    { bin: 'mpv', args: (f) => ['--no-video', '--really-quiet', f] },
    { bin: 'paplay', args: (f) => [f] },
    { bin: 'aplay', args: (f) => ['-q', f] },
  ];
  for (const c of candidates) {
    const check = spawnSync('which', [c.bin], { stdio: 'ignore' });
    if (check.status === 0) {
      cachedLinuxPlayer = c;
      return c;
    }
  }
  cachedLinuxPlayer = null;
  return null;
}

export function isPlaying() {
  return Boolean(activePlayerProc && !activePlayerProc.killed);
}

export function stopLocalPlayback() {
  const wasPlaying = isPlaying();
  if (activePlayerProc && !activePlayerProc.killed) {
    try {
      activePlayerProc.kill();
    } catch {
      // ignore kill race
    }
  }
  activePlayerProc = null;
  return wasPlaying;
}

/**
 * Play a local audio file non-blockingly through the system speaker.
 * Automatically stops any previous playback first to prevent overlapping audio.
 */
export function playLocalAudio(filePath) {
  stopLocalPlayback();
  const abs = path.resolve(filePath);
  const ext = path.extname(abs).toLowerCase();

  let proc = null;

  if (process.platform === 'win32') {
    const escaped = abs.replace(/'/g, "''");
    const psScript =
      ext === '.wav'
        ? `$p = New-Object System.Media.SoundPlayer '${escaped}'; $p.PlaySync()`
        : [
            'Add-Type -AssemblyName PresentationCore',
            '$mp = New-Object System.Windows.Media.MediaPlayer',
            `$mp.Open([Uri]'${escaped}')`,
            '$mp.Play()',
            '$t = 0',
            'while (-not $mp.NaturalDuration.HasTimeSpan -and $t -lt 60) { Start-Sleep -Milliseconds 100; $t++ }',
            'if ($mp.NaturalDuration.HasTimeSpan) { Start-Sleep -Milliseconds ([int]$mp.NaturalDuration.TimeSpan.TotalMilliseconds + 250) } else { Start-Sleep -Seconds 8 }',
            '$mp.Close()',
          ].join('; ');

    proc = spawn(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', psScript],
      { stdio: 'ignore', windowsHide: true }
    );
  } else if (process.platform === 'darwin') {
    proc = spawn('afplay', [abs], { stdio: 'ignore' });
  } else {
    const player = detectLinuxPlayer();
    if (!player) return { played: false, reason: 'No Linux audio player found (install ffplay, mpv, paplay, or aplay).' };
    proc = spawn(player.bin, player.args(abs), { stdio: 'ignore' });
  }

  activePlayerProc = proc;
  proc.on('exit', () => {
    if (activePlayerProc === proc) activePlayerProc = null;
  });
  proc.on('error', () => {
    if (activePlayerProc === proc) activePlayerProc = null;
  });

  return { played: true, platform: process.platform };
}
