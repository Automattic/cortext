import { __ } from '@wordpress/i18n';
import { Button, SearchControl, Spinner } from '@wordpress/components';
import { useState } from '@wordpress/element';

import useCollectionSearch from '../../hooks/useCollectionSearch';

import './CollectionPicker.scss';

export default function CollectionPicker( {
	selectedId = '',
	onSelect,
	query: queryOverrides,
} ) {
	// Every document that defines a schema, searched on the server so
	// collections past the first page stay reachable.
	const [ query, setQuery ] = useState( '' );
	const { records, isResolving, hasResolved } = useCollectionSearch(
		query,
		queryOverrides
	);
	if ( ! query && hasResolved && ! records?.length ) {
		return (
			<p className="cortext-data-view-picker__empty">
				{ __( 'No collections yet.', 'cortext' ) }
			</p>
		);
	}

	let results;
	if ( ! records?.length ) {
		results = isResolving ? (
			<Spinner />
		) : (
			<p className="cortext-data-view-picker__empty">
				{ __( 'No collections match.', 'cortext' ) }
			</p>
		);
	} else {
		results = records.map( ( collection ) => {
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
					{ collection.title?.rendered ||
						collection.title?.raw ||
						`#${ collection.id }` }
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
				placeholder={ __( 'Search collections', 'cortext' ) }
			/>
			{ results }
		</div>
	);
}
