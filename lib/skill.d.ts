export interface SkillRegistration {
    name: string;
    description: string;
    content: string;
    resourceBase: {
        kind: 'directory';
        path: string;
    };
    source?: string;
}
export interface SkillsService {
    register(definition: SkillRegistration): () => void;
}
export declare const SKILL_NAMES: readonly ["dsh-ppt"];
export declare function bundledSkillsDir(): string;
export declare function parseSkillFile(text: string): {
    name: string;
    description: string;
    content: string;
};
export declare function registerPptSkill(ctx: {
    skills: SkillsService;
}): () => void;
