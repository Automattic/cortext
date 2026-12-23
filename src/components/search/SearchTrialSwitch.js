// Only for the trial: changes how the palette adds filters while it's open or
// closed, without reloading. Goes away with the choice.
import { createPortal, useState } from '@wordpress/element';

const STORAGE_KEY = 'cortext.searchTrialMode';
const MODES = [
	[ 'a', 'A · Below the box' ],
	[ 'b', 'B · As suggestions' ],
	[ 'both', 'Both' ],
];

export function useTrialMode() {
	const [ mode, setMode ] = useState( () => {
		const saved = window.localStorage.getItem( STORAGE_KEY );
		return MODES.some( ( [ value ] ) => value === saved ) ? saved : 'both';
	} );
	return [
		mode,
		( next ) => {
			window.localStorage.setItem( STORAGE_KEY, next );
			setMode( next );
		},
	];
}

export default function SearchTrialSwitch( { mode, onChange } ) {
	return createPortal(
		<div className="cortext-search-trial" role="group" aria-label="Trial">
			<span>Trial</span>
			{ MODES.map( ( [ value, label ] ) => (
				<button
					key={ value }
					type="button"
					aria-pressed={ mode === value }
					// Keeps the focus, and the palette, where they are.
					onMouseDown={ ( event ) => event.preventDefault() }
					onClick={ () => onChange( value ) }
				>
					{ label }
				</button>
			) ) }
		</div>,
		document.body
	);
}
