import { adjacent, coordinate, placeName } from './shared.js';
import type { RouteBoard } from './shared.js';

interface BoardProps {
  map: RouteBoard;
  tracks: number[];
  train: number;
  target: number;
  preview?: boolean;
  choices?: ReadonlySet<number>;
  actionLabel?: string;
  choose?: (cell: number) => void;
}

function railDirection(cell: number, neighbor: number, width: number): string {
  if (neighbor === cell - width) return 'north';
  if (neighbor === cell + width) return 'south';
  return neighbor > cell ? 'east' : 'west';
}

export function RailGrid({ map, tracks, train, target, preview = false, choices, actionLabel, choose }: BoardProps) {
  const rails = new Set([map.yard, ...map.stations, ...tracks]);
  function square(cell: number) {
    const code = map.cells[cell];
    const station = map.stations.includes(cell);
    const laid = rails.has(cell);
    const available = choices?.has(cell) ?? false;
    const terrain = code === '~' ? 'water' : code === '#' ? 'rock' : 'land';
    const origin = cell === map.yard;
    const place = station || origin ? placeName(map, cell) : undefined;
    const description = [coordinate(map, cell), place, terrain, laid ? 'track' : '', cell === target ? 'next delivery' : '',
      cell === train ? 'train here' : ''].filter(Boolean).join(', ');
    const label = available ? actionLabel + ' at ' + description : description;
    const classes = ['route-cell', 'terrain-' + terrain, laid ? 'laid' : '', available ? 'available' : '',
      cell === target ? 'delivery-target' : ''].filter(Boolean).join(' ');
    const content = <>
      {laid && adjacent(map, cell).filter(n => rails.has(n)).map(n =>
        <span key={n} className={'rail-link ' + railDirection(cell, n, map.width)} aria-hidden="true" />)}
      {!preview && <small className="cell-coordinate" aria-hidden="true">{coordinate(map, cell)}</small>}
      {place ? <span className={'station-marker' + (origin ? ' yard' : '')} aria-hidden="true">{origin ? 'Y' : code}</span>
        : laid ? <span className="track-pin" aria-hidden="true" />
        : terrain === 'rock' ? <span className="rock-mark" aria-hidden="true">▲</span>
        : terrain === 'water' ? <span className="water-mark" aria-hidden="true">≈</span> : null}
      {cell === train && <span className="train-marker" aria-hidden="true"><i /></span>}
    </>;
    return preview ? <span key={cell} className={classes}>{content}</span> :
      <button key={cell} type="button" className={classes} aria-label={label} title={description}
        disabled={!available} onClick={() => choose?.(cell)}>{content}</button>;
  }
  return <div className="rail-grid" role={preview ? undefined : 'group'} aria-label={preview ? undefined : map.title + ' board'}>
    {Array.from({ length: map.cells.length / map.width }, (_, row) =>
      <div className="rail-row" key={row}>{Array.from({ length: map.width }, (_, col) => square(row * map.width + col))}</div>)}
  </div>;
}
