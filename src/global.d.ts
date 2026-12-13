import type { MapNode } from './model';

declare global {
  interface MindMapView { x: number; y: number; k: number }
  /** Стан редактора для тестів і рушія запису відео. */
  interface Window { mindMap: { readonly root: MapNode; readonly mapId: string; readonly view: MindMapView } }
}
