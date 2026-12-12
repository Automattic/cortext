import { useId, useRef } from '@wordpress/element';
import { __, isRTL } from '@wordpress/i18n';
import { Icon } from '@wordpress/icons';

import { layoutIcon } from './dataViewLayouts';

// The views of a published collection, as tabs visitors switch between.
// Unlike the editor's tabs there is nothing to change here: no menu, no
// adding, no reordering.
export default function PublicViewTabs( {
	views,
	activeSlug,
	onSelect,
	children,
} ) {
	const id = `cortext-public-view${ useId() }`;
	const tabRefs = useRef( new Map() );
	const slugs = views.map( ( entry ) => entry.slug );

	const selectAndFocus = ( slug ) => {
		onSelect( slug );
		tabRefs.current.get( slug )?.focus();
	};

	const onKeyDown = ( event ) => {
		const index = slugs.indexOf( activeSlug );
		const forward = isRTL() ? 'ArrowLeft' : 'ArrowRight';
		const backward = isRTL() ? 'ArrowRight' : 'ArrowLeft';
		const next = {
			[ forward ]: slugs[ ( index + 1 ) % slugs.length ],
			[ backward ]: slugs[ ( index - 1 + slugs.length ) % slugs.length ],
			Home: slugs[ 0 ],
			End: slugs[ slugs.length - 1 ],
		}[ event.key ];
		if ( next ) {
			event.preventDefault();
			selectAndFocus( next );
		}
	};

	return (
		<div className="cortext-public-views">
			<div
				className="cortext-public-views__tabs"
				role="tablist"
				aria-label={ __( 'Views', 'cortext' ) }
			>
				{ views.map( ( entry ) => {
					const isActive = entry.slug === activeSlug;
					return (
						<button
							key={ entry.slug }
							ref={ ( node ) => {
								if ( node ) {
									tabRefs.current.set( entry.slug, node );
								} else {
									tabRefs.current.delete( entry.slug );
								}
							} }
							type="button"
							id={ `${ id }-${ entry.slug }` }
							className="cortext-public-views__tab"
							role="tab"
							aria-selected={ isActive }
							aria-controls={ `${ id }-panel` }
							tabIndex={ isActive ? 0 : -1 }
							onClick={ () => onSelect( entry.slug ) }
							onKeyDown={ onKeyDown }
						>
							<Icon
								icon={ layoutIcon( entry.view?.type ) }
								size={ 20 }
							/>
							<span>{ entry.title }</span>
						</button>
					);
				} ) }
			</div>
			<div
				id={ `${ id }-panel` }
				role="tabpanel"
				aria-labelledby={ `${ id }-${ activeSlug }` }
			>
				{ children }
			</div>
		</div>
	);
}
