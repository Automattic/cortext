import {
	nextViewSlug,
	normalizeViewConfig,
	uniqueViewTitle,
} from './collectionViewConfig';

function isEqual( a, b ) {
	return JSON.stringify( a ) === JSON.stringify( b );
}

function bySlug( { view_list: viewList } ) {
	return new Map( viewList.map( ( entry ) => [ entry.slug, entry ] ) );
}

// Lists every view once, in the order of `first`, with the views only
// `second` has right after the one they follow there.
function orderedSlugs( first, second ) {
	const slugs = first.slice();
	second.forEach( ( slug, index ) => {
		if ( ! slugs.includes( slug ) ) {
			slugs.splice(
				index > 0 ? slugs.indexOf( second[ index - 1 ] ) + 1 : 0,
				0,
				slug
			);
		}
	} );
	return slugs;
}

/**
 * Puts the changes made here on top of views that were saved somewhere else
 * in the meantime. Each side keeps what only it changed. When both changed
 * the same view, the one from here wins, as the later change. A change
 * nobody made here (`touched` doesn't name the view), such as filling in a
 * new view's columns, gives way instead.
 *
 * @param {Object}      base    Views both sides started from.
 * @param {Object}      mine    Views as changed here.
 * @param {Object}      theirs  Views as saved now.
 * @param {Set<string>} touched Slugs of the views someone changed here.
 * @return {Object} The merged `viewConfig`; `renamed`, new slugs by old one
 *                  for views added on both sides under the same slug; and what
 *                  the person should know about: `overwritten` (the other
 *                  side's version of views both changed), `restored` (changed
 *                  here, deleted there) and `kept` (deleted here, changed
 *                  there).
 */
export function mergeViewConfigs( base, mine, theirs, touched ) {
	const [ from, ours, other ] = [ base, mine, theirs ].map( ( config ) =>
		normalizeViewConfig( config )
	);
	const baseViews = bySlug( from );
	const theirViews = bySlug( other );
	const renamed = {};
	const added = other.view_list.slice();
	const ourList = ours.view_list.map( ( entry ) => {
		const { slug } = entry;
		if (
			baseViews.has( slug ) ||
			! theirViews.has( slug ) ||
			isEqual( entry, theirViews.get( slug ) )
		) {
			return entry;
		}
		const copy = {
			...entry,
			slug: nextViewSlug( [ ...added, ...ours.view_list ] ),
			title: uniqueViewTitle( entry.title, added ),
		};
		added.push( copy );
		renamed[ slug ] = copy.slug;
		return copy;
	} );
	const ourViews = bySlug( { view_list: ourList } );

	const overwritten = [];
	const restored = [];
	const kept = [];
	const pick = ( slug ) => {
		const was = baseViews.get( slug );
		const our = ourViews.get( slug );
		const their = theirViews.get( slug );
		if ( ! was ) {
			return our ?? their;
		}
		if ( ! our ) {
			if ( ! their || isEqual( their, was ) ) {
				return null;
			}
			kept.push( their );
			return their;
		}
		if ( isEqual( our, was ) || ! touched.has( slug ) ) {
			// Without a change on the other side, an automatic one stands.
			return their && isEqual( their, was ) ? our : their;
		}
		if ( ! their ) {
			restored.push( our );
		} else if ( ! isEqual( their, was ) && ! isEqual( their, our ) ) {
			overwritten.push( their );
		}
		return our;
	};

	const slugsOf = ( list ) => list.map( ( { slug } ) => slug );
	const movedHere = ! isEqual(
		slugsOf( ourList ).filter( ( slug ) => baseViews.has( slug ) ),
		slugsOf( from.view_list ).filter( ( slug ) => ourViews.has( slug ) )
	);
	const ourSlugs = slugsOf( ourList );
	const theirSlugs = slugsOf( other.view_list );
	const viewList = (
		movedHere
			? orderedSlugs( ourSlugs, theirSlugs )
			: orderedSlugs( theirSlugs, ourSlugs )
	)
		.map( pick )
		.filter( Boolean );

	const pickKey = ( key ) =>
		isEqual( ours[ key ], from[ key ] ) ? other[ key ] : ours[ key ];

	return {
		viewConfig: {
			default_view: pickKey( 'default_view' ),
			default_layouts: pickKey( 'default_layouts' ),
			// Each side can delete the views the other one left.
			view_list: viewList.length ? viewList : other.view_list,
		},
		renamed,
		overwritten,
		restored,
		kept: viewList.length ? kept : other.view_list,
	};
}
