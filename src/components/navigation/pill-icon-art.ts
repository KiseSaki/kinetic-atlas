import type { PillPage } from './pill-geometry';

function roundedRect(x: number, y: number, width: number, height: number, radius: number): string {
  return `M${x + radius} ${y}H${x + width - radius}a${radius} ${radius} 0 0 1 ${radius} ${radius}v${height - 2 * radius}a${radius} ${radius} 0 0 1 -${radius} ${radius}H${x + radius}a${radius} ${radius} 0 0 1 -${radius} -${radius}v-${height - 2 * radius}a${radius} ${radius} 0 0 1 ${radius} -${radius}Z`;
}

interface PillIconArt {
  path: string;
  fillRule: 'evenodd' | 'nonzero';
  rotation: 0 | -45;
}

// 备用图标和玻璃采样使用同一组轮廓。
export const pillIconArt: Record<PillPage, PillIconArt> = {
  index: {
    path: 'M2.6 7.9 10.7 2.4Q12 1.5 13.3 2.4L21.4 7.9Q22 8.4 22 9.7V19.4Q22 22 19.5 22H4.5Q2 22 2 19.4V9.7Q2 8.4 2.6 7.9ZM10.6 12.3V16.8A1.4 1.4 0 0 0 13.4 16.8V12.3A1.4 1.4 0 0 0 10.6 12.3Z',
    fillRule: 'evenodd',
    rotation: 0,
  },
  library: {
    path: [
      roundedRect(-5, -1.85, 10, 3.7, 1),
      ...[-1, 1].flatMap((side) => [
        roundedRect(side * 6.65 - 2.25, -8, 4.5, 16, 1.7),
        roundedRect(side * 10.93 - 1.22, -4.9, 2.44, 9.8, 1.16),
      ]),
    ].join(''),
    fillRule: 'nonzero',
    rotation: -45,
  },
  diary: {
    path: 'M6.5 3.7V2.6a1.25 1.25 0 0 1 2.5 0v1.1h6V2.6a1.25 1.25 0 0 1 2.5 0v1.1h.8A3.7 3.7 0 0 1 22 7.4v11a3.7 3.7 0 0 1-3.7 3.7H5.7A3.7 3.7 0 0 1 2 18.4v-11a3.7 3.7 0 0 1 3.7-3.7Z'
      + roundedRect(4.3, 9.1, 15.4, 10.7, 1.35)
      + roundedRect(7, 11.55, 2.5, 2.5, 0.65)
      + roundedRect(10.75, 11.55, 2.5, 2.5, 0.65)
      + roundedRect(14.5, 11.55, 2.5, 2.5, 0.65)
      + roundedRect(7, 15.25, 2.5, 2.5, 0.65)
      + roundedRect(10.75, 15.25, 2.5, 2.5, 0.65),
    fillRule: 'evenodd',
    rotation: 0,
  },
  training: {
    path: 'M6.2 2.8H7.6V4.1A2 2 0 0 0 9.6 6.1H14.4A2 2 0 0 0 16.4 4.1V2.8H17.8A3.5 3.5 0 0 1 21.3 6.3V19A3.5 3.5 0 0 1 17.8 22.5H6.2A3.5 3.5 0 0 1 2.7 19V6.3A3.5 3.5 0 0 1 6.2 2.8ZM6.9 13.55 10.3 16.95Q11 17.65 11.7 16.95L17.5 11.15Q18.55 9.4 16.15 9.6L11 14.7 8.4 12.05Q6.5 11.15 6.9 13.55Z'
      + roundedRect(8.8, 1.25, 6.4, 3.65, 1.2),
    fillRule: 'evenodd',
    rotation: 0,
  },
  profile: {
    path: 'M17.35 7.15A5.35 5.35 0 1 0 6.65 7.15A5.35 5.35 0 1 0 17.35 7.15M2.4 20C2.4 15.9 6.9 14.3 12 14.3S21.6 15.9 21.6 20Q21.6 22 19.6 22H4.4Q2.4 22 2.4 20',
    fillRule: 'evenodd',
    rotation: 0,
  },
};
