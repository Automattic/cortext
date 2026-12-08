// The board's class and column width. Columns are as wide as the grid's
// preview size, and the grid's density sets the gaps.
export function boardContainerProps( view ) {
	const density = view?.layout?.density;
	return {
		className:
			'cortext-board' + ( density ? ` cortext-board--${ density }` : '' ),
		style: {
			'--cortext-board-column-width': `${
				view?.layout?.previewSize ?? 230
			}px`,
		},
	};
}
