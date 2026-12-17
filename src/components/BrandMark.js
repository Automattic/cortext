import { getBrandMark } from '../settings';

import './BrandMark.scss';

// The Cortext icon in the colors of the look on screen: the fill takes the
// surface behind it and the lines take the accent.
export default function BrandMark( { className } ) {
	const mark = getBrandMark();
	if ( ! mark ) {
		return null;
	}
	return (
		<span
			className={ `cortext-brand-mark ${ className ?? '' }` }
			style={ {
				'--cortext-brand-mark-fill': `url(${ mark.fill })`,
				'--cortext-brand-mark-lines': `url(${ mark.lines })`,
			} }
		>
			<span className="cortext-brand-mark__fill" />
			<span className="cortext-brand-mark__lines" />
		</span>
	);
}
