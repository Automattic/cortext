import './Badge.scss';

/**
 * A small marker next to a name or a title: a label (Default, Beta), the
 * state of an import (`error`, `done`) or a count (`counter`). It follows
 * the interface's corners and the palette's surfaces.
 *
 * @param {Object}                           props
 * @param {'label'|'counter'|'error'|'done'} [props.variant='label']
 * @param {string}                           [props.className]
 */
export default function Badge( { variant = 'label', className, ...props } ) {
	return (
		<span
			className={ [ 'cortext-badge', `is-${ variant }`, className ]
				.filter( Boolean )
				.join( ' ' ) }
			{ ...props }
		/>
	);
}
