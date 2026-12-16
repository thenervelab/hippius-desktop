export interface DiagonalTextureSvgOptions {
  color?: string;
  opacity?: number;
  size?: number;
  lineWidth?: number;
}

const buildDiagonalTextureSvg = ({
  color = "black",
  opacity = 0.13,
  size = 4,
  lineWidth = 0.363636,
}: DiagonalTextureSvgOptions = {}) => `
<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" fill="none">
<path d="M${size} 0L0 ${size}" stroke="${color}" stroke-opacity="${opacity}" stroke-width="${lineWidth}"/>
</svg>`;

export const getDiagonalTextureSvgBackgroundImage = (
  options: DiagonalTextureSvgOptions = {},
) =>
  `url("data:image/svg+xml,${encodeURIComponent(buildDiagonalTextureSvg(options))}")`;
