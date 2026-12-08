import type {Move} from '../shared/engine.ts'

/**
 * Six 6×6 practice boards, found by search with the rules engine. Each move is legal on its board,
 * in order, and the last one clears it. The first seven moves always teach the same things:
 * a match, a pounce, the trap, a cage, a 4-match that drops a rope, the rope, and a second hunter.
 * Lowercase letters are caged animals.
 */
export const PRACTICE_BOARDS: {rows: string[]; sol: Move[]}[] = [
  {
    rows: ['RDBBRC', 'RDDRrC', 'CRBDDR', 'BBRBCB', 'RDDCBC', 'CWDCCD'],
    sol: [
      {type: 'move', x1: 3, y1: 1, x2: 3, y2: 2},
      {type: 'pounce', x1: 1, y1: 4, x2: 5, y2: 0},
      {type: 'move', x1: 0, y1: 3, x2: 1, y2: 3},
      {type: 'move', x1: 4, y1: 1, x2: 4, y2: 2},
      {type: 'move', x1: 0, y1: 2, x2: 1, y2: 2},
      {type: 'rope', rx: 0, ry: 4, x1: 2, y1: 1, x2: 4, y2: 3},
      {type: 'pounce', x1: 4, y1: 2, x2: 2, y2: 4},
      {type: 'move', x1: 4, y1: 5, x2: 5, y2: 5},
      {type: 'move', x1: 3, y1: 5, x2: 4, y2: 5},
      {type: 'pounce', x1: 2, y1: 5, x2: 4, y2: 4},
    ],
  },
  {
    rows: ['CCBRWD', 'RBRCDR', 'RDDbRR', 'CBCCBD', 'DDCDRD', 'BBRBCC'],
    sol: [
      {type: 'move', x1: 0, y1: 3, x2: 1, y2: 3},
      {type: 'pounce', x1: 0, y1: 0, x2: 0, y2: 5},
      {type: 'move', x1: 4, y1: 1, x2: 5, y2: 1},
      {type: 'move', x1: 3, y1: 3, x2: 3, y2: 4},
      {type: 'move', x1: 5, y1: 2, x2: 4, y2: 2},
      {type: 'rope', rx: 5, ry: 4, x1: 1, y1: 3, x2: 4, y2: 4},
      {type: 'pounce', x1: 0, y1: 3, x2: 0, y2: 5},
      {type: 'move', x1: 4, y1: 3, x2: 5, y2: 3},
      {type: 'pounce', x1: 1, y1: 4, x2: 5, y2: 5},
      {type: 'pounce', x1: 4, y1: 5, x2: 3, y2: 5},
    ],
  },
  {
    rows: ['BRDDRB', 'WBCRRC', 'CCRDBR', 'BBDRDB', 'CDCCBd', 'RCRDCD'],
    sol: [
      {type: 'move', x1: 4, y1: 2, x2: 5, y2: 2},
      {type: 'pounce', x1: 1, y1: 0, x2: 3, y2: 2},
      {type: 'move', x1: 0, y1: 2, x2: 0, y2: 3},
      {type: 'move', x1: 4, y1: 4, x2: 5, y2: 4},
      {type: 'move', x1: 1, y1: 4, x2: 1, y2: 5},
      {type: 'rope', rx: 2, ry: 4, x1: 2, y1: 2, x2: 1, y2: 5},
      {type: 'pounce', x1: 1, y1: 3, x2: 3, y2: 3},
      {type: 'pounce', x1: 5, y1: 3, x2: 3, y2: 4},
      {type: 'pounce', x1: 2, y1: 3, x2: 5, y2: 4},
      {type: 'pounce', x1: 4, y1: 5, x2: 1, y2: 5},
    ],
  },
  {
    rows: ['RBCBCR', 'DRRDDR', 'WDRBDD', 'CBCdCD', 'BBRCCB', 'DRCBRC'],
    sol: [
      {type: 'move', x1: 0, y1: 0, x2: 0, y2: 1},
      {type: 'pounce', x1: 2, y1: 2, x2: 0, y2: 4},
      {type: 'move', x1: 0, y1: 4, x2: 0, y2: 5},
      {type: 'move', x1: 3, y1: 2, x2: 3, y2: 3},
      {type: 'move', x1: 2, y1: 4, x2: 3, y2: 4},
      {type: 'rope', rx: 2, ry: 5, x1: 4, y1: 1, x2: 4, y2: 5},
      {type: 'pounce', x1: 5, y1: 5, x2: 1, y2: 5},
      {type: 'pounce', x1: 1, y1: 3, x2: 0, y2: 5},
      {type: 'pounce', x1: 5, y1: 5, x2: 5, y2: 2},
      {type: 'move', x1: 3, y1: 2, x2: 3, y2: 3},
    ],
  },
  {
    rows: ['DDRCRd', 'DBBDWC', 'BDBRBR', 'DBRBCC', 'RCRCDR', 'CCBRDC'],
    sol: [
      {type: 'move', x1: 3, y1: 2, x2: 3, y2: 3},
      {type: 'pounce', x1: 1, y1: 1, x2: 2, y2: 1},
      {type: 'move', x1: 3, y1: 1, x2: 4, y2: 1},
      {type: 'move', x1: 5, y1: 0, x2: 4, y2: 0},
      {type: 'move', x1: 0, y1: 2, x2: 1, y2: 2},
      {type: 'rope', rx: 0, ry: 3, x1: 1, y1: 1, x2: 2, y2: 5},
      {type: 'pounce', x1: 3, y1: 2, x2: 2, y2: 2},
      {type: 'move', x1: 2, y1: 4, x2: 3, y2: 4},
      {type: 'pounce', x1: 5, y1: 2, x2: 2, y2: 5},
      {type: 'rope', rx: 3, ry: 5, x1: 5, y1: 4, x2: 1, y2: 5},
    ],
  },
  {
    rows: ['CdBDRR', 'RBCDDB', 'RWCBBR', 'CDDRBD', 'CBCBDC', 'RCCRRD'],
    sol: [
      {type: 'move', x1: 2, y1: 3, x2: 2, y2: 4},
      {type: 'pounce', x1: 0, y1: 3, x2: 4, y2: 5},
      {type: 'move', x1: 1, y1: 2, x2: 2, y2: 2},
      {type: 'move', x1: 1, y1: 2, x2: 2, y2: 2},
      {type: 'move', x1: 2, y1: 3, x2: 2, y2: 4},
      {type: 'rope', rx: 3, ry: 4, x1: 5, y1: 4, x2: 3, y2: 5},
      {type: 'pounce', x1: 5, y1: 1, x2: 4, y2: 3},
      {type: 'pounce', x1: 5, y1: 3, x2: 0, y2: 1},
      {type: 'pounce', x1: 3, y1: 5, x2: 5, y2: 5},
      {type: 'pounce', x1: 0, y1: 4, x2: 4, y2: 5},
    ],
  },
]
