// Os quatro desenhos chapados, pelo `kind` do `Stage`.
import type { Stage } from "../../look/look";
import { LOOSE_CD } from "./cd";
import { CD_PLAYER } from "./cdPlayer";
import { TAPE } from "./tape";
import type { FlatKind } from "./types";
import { VINYL } from "./vinyl";

export const FLAT: Record<Stage["kind"], FlatKind> = { cd: LOOSE_CD, "cd-player": CD_PLAYER, vinyl: VINYL, tape: TAPE };
