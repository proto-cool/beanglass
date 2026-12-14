/**
 * Zero-allocation uniform-grid spatial hash using flat Int32Arrays.
 * Covers the hourglass interior [-0.66, 0.66] x [-1.08, 1.08].
 */
export class SpatialHash {
  readonly minX: number;
  readonly minY: number;
  readonly invCellSize: number;
  readonly cols: number;
  readonly rows: number;
  readonly cellCount: number;
  readonly head: Int32Array;
  readonly next: Int32Array;
  readonly itemCellX: Int16Array;
  readonly itemCellY: Int16Array;

  constructor(
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
    cellSize: number,
    maxItems: number
  ) {
    this.minX = minX;
    this.minY = minY;
    this.invCellSize = 1.0 / cellSize;
    this.cols = Math.max(1, Math.ceil((maxX - minX) / cellSize));
    this.rows = Math.max(1, Math.ceil((maxY - minY) / cellSize));
    this.cellCount = this.cols * this.rows;
    this.head = new Int32Array(this.cellCount);
    this.next = new Int32Array(maxItems);
    this.itemCellX = new Int16Array(maxItems);
    this.itemCellY = new Int16Array(maxItems);
    this.head.fill(-1);
  }

  clear(): void {
    this.head.fill(-1);
  }

  insert(index: number, x: number, y: number): void {
    let cx = ((x - this.minX) * this.invCellSize) | 0;
    if (x < this.minX) cx = 0;
    else if (cx >= this.cols) cx = this.cols - 1;
    let cy = ((y - this.minY) * this.invCellSize) | 0;
    if (y < this.minY) cy = 0;
    else if (cy >= this.rows) cy = this.rows - 1;
    this.itemCellX[index] = cx;
    this.itemCellY[index] = cy;
    const cell = cy * this.cols + cx;
    this.next[index] = this.head[cell];
    this.head[cell] = index;
  }

  cellX(x: number): number {
    if (x < this.minX) return 0;
    const cx = ((x - this.minX) * this.invCellSize) | 0;
    return cx >= this.cols ? this.cols - 1 : cx;
  }

  cellY(y: number): number {
    if (y < this.minY) return 0;
    const cy = ((y - this.minY) * this.invCellSize) | 0;
    return cy >= this.rows ? this.rows - 1 : cy;
  }
}
