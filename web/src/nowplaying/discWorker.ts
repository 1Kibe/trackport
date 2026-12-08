// Entrada do worker do CD (criado em disc.ts). Um arquivo da mesma origem, e não um blob: a CSP do
// TrackPort só deixa rodar scripts do próprio servidor.
import { type DiscPort, serveDisc } from "./discHost";

serveDisc(self as unknown as DiscPort);
