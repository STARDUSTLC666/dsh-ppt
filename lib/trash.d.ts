/** Move multiple regular files or directories to the OS Recycle Bin / Trash in strict order. */
export declare function movePathsToTrash(targetPaths: string[], signal?: AbortSignal): Promise<{
    moved: string[];
    missing: string[];
}>;
/** Move a single existing regular file or directory to the OS Recycle Bin / Trash. */
export declare function movePathToTrash(targetPath: string, signal?: AbortSignal): Promise<{
    moved: boolean;
    missing?: boolean;
}>;
