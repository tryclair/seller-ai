import { runCLI, reportDeployError } from './deploy';
await runCLI(process.argv.slice(2), true).catch(reportDeployError);
