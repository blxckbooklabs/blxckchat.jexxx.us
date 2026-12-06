import * as readline from "readline";
import chalk from "chalk";
/**
 * Interactive y/n confirmation gate. Every tool marked requiresConfirmation
 * routes through here before execute() runs — the agent loop never
 * bypasses this, regardless of how confident the model's tool call looks.
 */
export function confirmToolCall(toolName, args) {
    console.log(chalk.yellow(`\n[BLXCKCHAT] Wants to run: ${toolName}`));
    console.log(chalk.dim(JSON.stringify(args, null, 2)));
    // Without a terminal there is nobody to answer, and waiting would hang. Deny, and say why.
    if (!process.stdin.isTTY) {
        console.log("Confirmation needs a terminal, so this action was not allowed. Run it again in an interactive terminal.");
        return Promise.resolve(false);
    }
    const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout,
    });
    return new Promise((resolve) => {
        // Ctrl+D or a closed input counts as "no".
        rl.on("close", () => resolve(false));
        rl.question(chalk.cyan("Allow this action? (y/N): "), (answer) => {
            rl.close();
            resolve(answer.trim().toLowerCase().startsWith("y"));
        });
    });
}
//# sourceMappingURL=confirm.js.map