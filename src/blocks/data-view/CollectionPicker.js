import { __, sprintf } from '@wordpress/i18n';
import { Button, SearchControl, Spinner } from '@wordpress/components';
import { useState } from '@wordpress/element';

import { traitLabel } from '../../documents/traits';
import useCollectionSearch from '../../hooks/useCollectionSearch';

export default function CollectionPicker( {
	selectedId = '',
	excludeId = null,
	showSingularName = false,
	onSelect,
} ) {
	// Every document that defines a schema, searched on the server so
	// collections past the first page stay reachable. A picker of traits
	// names each one by its singular name and talks about traits throughout.
	const [ query, setQuery ] = useState( '' );
	const { records, isResolving, hasResolved } = useCollectionSearch( query, {
		withSingularName: showSingularName,
	} );
	const matches = records?.filter(
		( collection ) => collection.id !== excludeId
	);

	const collectionTitle = ( collection ) => {
		const title =
			collection.title?.rendered ||
			collection.title?.raw ||
			`#${ collection.id }`;
		return showSingularName
			? traitLabel( collection.meta?.cortext_singular_name, title )
			: title;
	};

	if ( ! query && hasResolved && ! matches?.length ) {
		return (
			<p className="cortext-data-view-picker__empty">
				{ showSingularName
					? __( 'No other traits yet.', 'cortext' )
					: __( 'No collections yet.', 'cortext' ) }
			</p>
		);
	}

	let results;
	if ( ! matches?.length ) {
		results = isResolving ? (
			<Spinner />
		) : (
			<p className="cortext-data-view-picker__empty">
				{ showSingularName
					? sprintf(
							/* translators: %s: what the user searched for. */
							__( 'No traits match “%s”.', 'cortext' ),
							query.trim()
					  )
					: __( 'No collections match your search.', 'cortext' ) }
			</p>
		);
	} else {
		results = matches.map( ( collection ) => {
			const isSelected =
				selectedId && Number( selectedId ) === collection.id;

			return (
				<Button
					key={ collection.id }
					className="cortext-collection-chooser__item"
					variant={ isSelected ? 'secondary' : 'tertiary' }
					isPressed={ isSelected }
					onClick={ () => onSelect( collection.id ) }
				>
					{ collectionTitle( collection ) }
				</Button>
			);
		} );
	}

	return (
		<div className="cortext-collection-chooser">
			<SearchControl
				__nextHasNoMarginBottom
				className="cortext-collection-chooser__search"
				value={ query }
				onChange={ setQuery }
				placeholder={
					showSingularName
						? __( 'Search traits', 'cortext' )
						: __( 'Search collections', 'cortext' )
				}
			/>
			{ results }
		</div>
	);
}
