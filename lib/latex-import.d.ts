type LatexWarning = {
    file: string;
    line: number;
    zh: string;
    en: string;
};
export interface LatexInspection {
    kind: 'latex-inspection';
    ok: true;
    main: string;
    key: string;
    mode: 'beamer' | 'paper';
    title: string;
    total: number;
    offset: number;
    nextOffset: number | null;
    slides: Array<Record<string, unknown>>;
    warnings: LatexWarning[];
    warningCount: number;
}
interface LatexBuild {
    kind: 'latex-build';
    title: string;
    slides: Array<Record<string, unknown>>;
    mode: string;
    warnings: LatexWarning[];
    warningCount: number;
}
type LatexPlan = LatexBuild | LatexInspection;
/** A slow or malformed TeX source must not block the Harness event loop. */
export declare function runLatexImport(request: Record<string, unknown>, signal?: AbortSignal): Promise<LatexPlan>;
export {};
