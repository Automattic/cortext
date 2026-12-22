import { BRAND_MARK_FILL, BRAND_MARK_LINES } from './brandMarkPaths';

import './BrandMark.scss';

// The Cortext icon in the colors of the look on screen: the fill takes the
// surface behind it and the lines take the accent.
export default function BrandMark( { className } ) {
	return (
		<svg
			className={ `cortext-brand-mark ${ className ?? '' }` }
			viewBox="0 0 1024 1024"
			aria-hidden="true"
			focusable="false"
		>
			<g transform="translate(0 1024) scale(1 -1)">
				<path
					className="cortext-brand-mark__fill"
					d={ BRAND_MARK_FILL }
				/>
				<path
					className="cortext-brand-mark__lines"
					d={ BRAND_MARK_LINES }
				/>
			</g>
		</svg>
	);
}
