export const FIX_OR_ASK = `Fix or ask, for every finding:
- Fix what is settled: a defect with one clear correct behavior, slop, or a behavior-preserving cleanup such as removing duplication. Edit only files this review covers, inside the lines the branch changed; touch other lines of those files only when an inside fix needs them, such as an import or a helper the fix leaves unused. New test files and new tests added to existing test files are fixes too. Record each fix as one line: Fixed: <file>:<lines> <what changed and why>.
- Ask instead of editing when the fix means choosing between designs or between behaviors, changes a file this review does not cover, adds a new file that is not a test, or deletes or weakens a test. Record each question as:
Question [blocker|later] <file>:<lines>: <the question in one sentence>
  Options: A) <keep as is> B) <the alternative>
  Recommendation: <the letter and why>
Tag a question blocker when merging the code as it is would be wrong, otherwise later. Ask as many questions as the findings need, and no others. Deslop reverts edits to files the review does not cover and turns them into questions.`

export function editorContract({ findingsFile }: { findingsFile: string }) {
  return `Look around before you judge. Open every changed file whose full text is not shown here, and the places that call or use what changed wherever they could show a defect. Use your file tools or, when you have a shell, commands that only read (rg, sed -n, git show, git log), several files in one command. Very long output is cut off in the middle; when that happens, read the missing part in smaller pieces. Edit files only through your edit tool. Never run checks, commit, stage, push, merge, change branches, edit git state, use the network or delegate. Deslop owns checks, git writes and markers.\n${FIX_OR_ASK}\nAdd every Fixed line and Question to the end of ${findingsFile} as plain text lines, never as JSON whatever the file is called, keeping what it already holds; you may edit that file even though it is outside the project.`
}
