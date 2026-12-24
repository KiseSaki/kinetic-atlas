import { fetch } from 'expo/fetch';

// 原生使用 Expo Fetch，确保拒绝重定向和省略 Cookie 的请求选项实际生效。
export const aiFetch = fetch as unknown as typeof globalThis.fetch;
