import apiFetch from '@wordpress/api-fetch';
import { Button, ComboboxControl } from '@wordpress/components';
import { useEffect, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { closeSmall } from '@wordpress/icons';
import { addQueryArgs } from '@wordpress/url';

import useDebouncedValue from '../../hooks/useDebouncedValue';

export function AiDocumentList( { documents, onRemove } ) {
	return (
		<ul className="cortext-ai-documents">
			{ documents.map( ( { id, title } ) => (
				<li key={ id }>
					<span>{ title }</span>
					<Button
						size="small"
						icon={ closeSmall }
						label={ sprintf(
							/* translators: %s: document title. */
							__( 'Remove “%s”', 'cortext' ),
							title
						) }
						onClick={ () => onRemove( id ) }
					/>
				</li>
			) ) }
		</ul>
	);
}

export default function AiDocumentPicker( {
	label,
	help,
	documents,
	onAdd,
	onRemove,
} ) {
	const [ search, setSearch ] = useState( '' );
	const debounced = useDebouncedValue( search, 200 );
	const [ found, setFound ] = useState( [] );

	useEffect( () => {
		let cancelled = false;
		apiFetch( {
			path: addQueryArgs( '/cortext/v1/documents', {
				search: debounced,
				per_page: 20,
			} ),
		} )
			.then(
				( response ) =>
					! cancelled && setFound( response.documents ?? [] )
			)
			.catch( () => {} );
		return () => {
			cancelled = true;
		};
	}, [ debounced ] );

	const chosen = new Set( documents.map( ( { id } ) => id ) );
	return (
		<div className="cortext-ai-picker">
			<ComboboxControl
				label={ label }
				help={ help }
				value={ null }
				placeholder={ __( 'Search documents', 'cortext' ) }
				options={ found
					.filter( ( { id } ) => ! chosen.has( id ) )
					.map( ( { id, title } ) => ( {
						value: String( id ),
						label: title || __( '(no title)', 'cortext' ),
					} ) ) }
				onFilterValueChange={ setSearch }
				onChange={ ( value ) => value && onAdd( Number( value ) ) }
				__next40pxDefaultSize
				__nextHasNoMarginBottom
			/>
			{ onRemove && documents.length > 0 ? (
				<AiDocumentList documents={ documents } onRemove={ onRemove } />
			) : null }
		</div>
	);
}
