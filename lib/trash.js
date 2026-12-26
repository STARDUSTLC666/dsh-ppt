import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
const execFileAsync = promisify(execFile);
const uniqueName = (base) => `${base}-${Date.now()}-${randomUUID().slice(0, 6)}`;
const WIN_TRASH_PS = [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName Microsoft.VisualBasic',
    '$items = @((ConvertFrom-Json $env:DSH_TRASH_TARGETS).paths)',
    '$ui = [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs',
    '$rc = [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin',
    'foreach ($p in $items) { if ([System.IO.File]::Exists($p)) { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, $ui, $rc) } elseif ([System.IO.Directory]::Exists($p)) { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($p, $ui, $rc) } }',
].join('; ');
function formatXdgDeletionDate(d) {
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
function moveAcrossDevices(src, dest, isDir) {
    try {
        renameSync(src, dest);
    }
    catch (error) {
        if (error?.code !== 'EXDEV')
            throw error;
        cpSync(src, dest, { recursive: isDir, preserveTimestamps: true, force: false, errorOnExist: true });
        rmSync(src, { recursive: isDir, force: true });
    }
}
function moveToXdgTrash(targetPath, isDir) {
    const dataHome = process.env.XDG_DATA_HOME && isAbsolute(process.env.XDG_DATA_HOME)
        ? process.env.XDG_DATA_HOME
        : join(homedir(), '.local', 'share');
    const filesDir = join(dataHome, 'Trash', 'files'), infoDir = join(dataHome, 'Trash', 'info');
    mkdirSync(filesDir, { recursive: true });
    mkdirSync(infoDir, { recursive: true });
    const base = basename(targetPath) || 'item';
    let name = base;
    for (let attempt = 0; attempt < 20; attempt++) {
        const infoPath = join(infoDir, `${name}.trashinfo`), destPath = join(filesDir, name);
        if (!existsSync(infoPath) && !existsSync(destPath)) {
            const encoded = targetPath.split('/').map(encodeURIComponent).join('/');
            try {
                writeFileSync(infoPath, `[Trash Info]\nPath=${encoded}\nDeletionDate=${formatXdgDeletionDate(new Date())}\n`, { flag: 'wx', mode: 0o600 });
            }
            catch (err) {
                if (err?.code === 'EEXIST') {
                    name = uniqueName(base);
                    continue;
                }
                throw err;
            }
            try {
                moveAcrossDevices(targetPath, destPath, isDir);
                return;
            }
            catch (err) {
                try {
                    rmSync(infoPath, { force: true });
                }
                catch { /* ignore cleanup error */ }
                throw err;
            }
        }
        name = uniqueName(base);
    }
    throw new Error('无法写入系统回收站，请重试');
}
function moveToMacTrashFallback(targetPath, isDir) {
    const trashDir = join(homedir(), '.Trash');
    mkdirSync(trashDir, { recursive: true });
    const base = basename(targetPath) || 'item';
    const dest = join(trashDir, existsSync(join(trashDir, base)) ? uniqueName(base) : base);
    moveAcrossDevices(targetPath, dest, isDir);
}
function isWindowsNetworkPath(targetPath) {
    // Reject both backslash and forward-slash UNC / device paths (\\host, //host, //?/UNC, \\?\UNC, etc.), allowing only \\?\X:\ extended local drive paths.
    return process.platform === 'win32' && /^[/\\]{2}/.test(targetPath) && !/^\\\\\?\\[A-Za-z]:\\/.test(targetPath);
}
function identity(st) {
    return [st.dev, st.ino, st.ctimeNs, st.size].join(':');
}
function unchanged(item) {
    const current = lstatSync(item.path, { bigint: true, throwIfNoEntry: false });
    if (!current)
        return false;
    if (current.isSymbolicLink() || identity(current) !== item.identity) {
        throw new Error('文件已被修改，已停止移动，请重新检查 / File changed during removal. Review the files and try again.');
    }
    return true;
}
function validateTargets(targetPaths) {
    const existing = [], missing = [];
    for (const targetPath of new Set(targetPaths)) {
        if (!targetPath || !isAbsolute(targetPath))
            throw new Error('移入回收站需要绝对路径');
        if (isWindowsNetworkPath(targetPath))
            throw new Error('网络共享路径不支持系统回收站，请改用「仅移出列表」或手动清理');
        let stat;
        try {
            stat = lstatSync(targetPath, { bigint: true });
        }
        catch (error) {
            const code = error?.code;
            if (code === 'ENOENT' || code === 'ENOTDIR') {
                missing.push(targetPath);
                continue;
            }
            throw error;
        }
        if (stat.isSymbolicLink())
            throw new Error('拒绝将符号链接移入回收站');
        const isDir = stat.isDirectory();
        if (!isDir && !stat.isFile())
            throw new Error('仅支持将普通文件或目录移入回收站');
        existing.push({ path: targetPath, isDir, identity: identity(stat) });
    }
    return { existing, missing };
}
/** Move multiple regular files or directories to the OS Recycle Bin / Trash in strict order. */
export async function movePathsToTrash(targetPaths, signal) {
    signal?.throwIfAborted();
    const { existing, missing } = validateTargets(targetPaths);
    if (existing.length === 0)
        return { moved: [], missing };
    if (process.platform === 'win32') {
        const busyErr = '文件或目录正被其他程序占用，或所在磁盘不支持系统回收站';
        try {
            await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WIN_TRASH_PS], {
                env: { ...process.env, DSH_TRASH_TARGETS: JSON.stringify({ paths: existing.map(i => i.path) }) },
                windowsHide: true,
                timeout: Math.max(15_000, Math.min(90_000, existing.length * 4_000)),
                signal,
            });
        }
        catch (error) {
            if (error?.name === 'AbortError')
                throw error;
            throw new Error(busyErr);
        }
        if (existing.some(i => existsSync(i.path)))
            throw new Error(busyErr);
        return { moved: existing.map(i => i.path), missing };
    }
    const isMac = process.platform === 'darwin';
    const fallback = isMac ? moveToMacTrashFallback : moveToXdgTrash;
    const moved = [];
    for (const item of existing) {
        signal?.throwIfAborted();
        if (!unchanged(item)) {
            missing.push(item.path);
            continue;
        }
        try {
            await execFileAsync(isMac ? '/usr/bin/trash' : 'gio', isMac ? [item.path] : ['trash', '--', item.path], { timeout: 15_000, signal });
        }
        catch (error) {
            if (error?.name === 'AbortError')
                throw error;
        }
        signal?.throwIfAborted();
        // The OS call may already have moved the original. Never move a replacement
        // that appeared at the same path while the native command was running.
        if (unchanged(item))
            fallback(item.path, item.isDir);
        moved.push(item.path);
    }
    return { moved, missing };
}
/** Move a single existing regular file or directory to the OS Recycle Bin / Trash. */
export async function movePathToTrash(targetPath, signal) {
    const result = await movePathsToTrash([targetPath], signal);
    return result.moved.length > 0 ? { moved: true } : { moved: false, missing: true };
}
