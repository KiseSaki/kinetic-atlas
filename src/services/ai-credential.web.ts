import { createAICredential } from './ai-credential-shared';

// 仅限本页运行期间，刷新或关闭后需要重新填写。
export const aiCredential = createAICredential();
export type { AICredentialSnapshot } from './ai-credential-shared';
