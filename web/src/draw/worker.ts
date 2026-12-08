import { type DrawScope, serveDraw } from "./host";

serveDraw(self as unknown as DrawScope);
