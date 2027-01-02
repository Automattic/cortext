import { useEffect } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';

/**
 * Lets people scroll a published table that is wider than its place with the
 * keyboard, and names it for screen readers. The element that scrolls is
 * DataViews' own, so its attributes are set from here, and only while there
 * is something to scroll.
 *
 * @param {Object} viewRef Ref to an element around the DataViews layout.
 * @param {string} title   Title of the collection.
 * @param {Array}  deps    What makes the layout or its table a new one.
 */
export default function useScrollableTable( viewRef, title, deps ) {
	useEffect( () => {
		const container = viewRef.current?.querySelector(
			'.dataviews-layout__container'
		);
		const table = container?.querySelector( '.dataviews-view-table' );
		if ( ! table || typeof window.ResizeObserver === 'undefined' ) {
			return;
		}

		const clear = () => {
			for ( const name of [ 'tabindex', 'role', 'aria-label' ] ) {
				container.removeAttribute( name );
			}
			container.style.scrollPaddingInlineStart = '';
		};
		const update = () => {
			if ( container.scrollWidth <= container.clientWidth ) {
				clear();
				return;
			}
			container.tabIndex = 0;
			container.setAttribute( 'role', 'region' );
			container.setAttribute(
				'aria-label',
				title
					? sprintf(
							/* translators: %s: Collection title. */
							__( 'Scrollable table: %s', 'cortext' ),
							title
					  )
					: __( 'Scrollable table', 'cortext' )
			);
			// Links that take focus stay clear of the first column, which
			// covers the start.
			const first = table.querySelector( 'thead th' );
			const { left, right } = container.getBoundingClientRect();
			const column = first?.getBoundingClientRect();
			if ( column ) {
				const isRtl =
					window.getComputedStyle( container ).direction === 'rtl';
				container.style.scrollPaddingInlineStart = `${ Math.max(
					0,
					Math.ceil(
						isRtl ? right - column.left : column.right - left
					)
				) }px`;
			}
		};

		const observer = new window.ResizeObserver( update );
		observer.observe( container );
		observer.observe( table );
		return () => {
			observer.disconnect();
			clear();
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ viewRef, title, ...deps ] );
}
