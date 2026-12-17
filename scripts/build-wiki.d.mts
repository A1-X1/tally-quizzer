export const REPO_URL: string
export const PAGES: { name: string; blurb: string; sections: string[] }[]
export function pageFile(name: string): string
export function slug(heading: string): string
export function splitReadme(readme: string): { intro: { line: string; code: boolean }[]; sections: { title: string; lines: { line: string; code: boolean }[] }[] }
export function buildWiki(readme: string, handwritten?: Record<string, string>): { files: Record<string, string>; problems: string[] }
