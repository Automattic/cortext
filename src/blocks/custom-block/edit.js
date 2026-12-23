import { __, sprintf } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';
import { InspectorControls, useBlockProps } from '@wordpress/block-editor';
import { Button, Notice, Placeholder, Spinner } from '@wordpress/components';
import { useCallback, useEffect, useMemo, useState } from '@wordpress/element';
import { plugins } from '@wordpress/icons';
import { addQueryArgs } from '@wordpress/url';

import CollectionPicker from '../data-view/CollectionPicker';
import { toRecordId } from '../../hooks/fieldIds';
import { useCollectionRowsInvalidation } from '../../hooks/rowInvalidation';
import useCollectionFields from '../../hooks/useCollectionFields';
import { DataPanel, ManagePanel } from './BlockSettings';
import CustomBlockFrame from './CustomBlockFrame';
import InstallForm from './InstallForm';
import { loadBlockCode, useInstalledBlocks } from './library';
import { matchProperties, missingProperties } from './matches';

const canManage = () =>
	window.cortextSettings?.capabilities?.manageOptions === true;

function useBlockContent( block, collectionId, matches ) {
	const [ code, setCode ] = useState( null );
	const [ data, setData ] = useState( null );
	const [ error, setError ] = useState( '' );
	const [ version, setVersion ] = useState( 0 );
	const { name, hash } = block;

	useCollectionRowsInvalidation(
		collectionId,
		useCallback( () => setVersion( ( current ) => current + 1 ), [] )
	);

	useEffect( () => {
		let isCurrent = true;
		loadBlockCode( { name, hash } ).then(
			( next ) => isCurrent && setCode( next ),
			( { message } ) => isCurrent && setError( message )
		);
		return () => {
			isCurrent = false;
		};
	}, [ name, hash ] );

	useEffect( () => {
		let isCurrent = true;
		apiFetch( {
			path: addQueryArgs( `/cortext/v1/custom-blocks/${ name }/data`, {
				collection: collectionId,
				matches,
			} ),
		} ).then(
			( next ) => {
				if ( isCurrent ) {
					setData( next );
					setError( '' );
				}
			},
			( { message } ) => isCurrent && setError( message )
		);
		return () => {
			isCurrent = false;
		};
		// The hash too: an update can read other properties.
	}, [ name, hash, collectionId, matches, version ] );

	return { code, data, error };
}

function BlockContent( { block, collectionId, matches, isSelected } ) {
	const { code, data, error } = useBlockContent(
		block,
		collectionId,
		matches
	);
	if ( error ) {
		return (
			<Notice status="error" isDismissible={ false }>
				{ error }
			</Notice>
		);
	}
	if ( code === null || ! data ) {
		return <Spinner />;
	}
	return (
		<>
			<CustomBlockFrame
				code={ code }
				data={ data }
				title={ block.title }
			/>
			{ /* The frame keeps its clicks, so the first one lands here and
			     selects the block. */ }
			{ ! isSelected && <div className="cortext-custom-block__cover" /> }
		</>
	);
}

export default function CustomBlockEdit( {
	attributes,
	setAttributes,
	isSelected,
} ) {
	const { name, collectionId, matches } = attributes;
	const blockProps = useBlockProps();
	const installed = useInstalledBlocks();
	const block = installed.find( ( item ) => item.name === name );
	const { fields: collectionFields, isResolving } =
		useCollectionFields( collectionId );
	const fields = useMemo(
		() =>
			collectionFields
				.filter( ( field ) => toRecordId( field.id ) )
				.map( ( field ) => ( {
					id: toRecordId( field.id ),
					label: field.label,
					type: field.cortextType,
					isStatus: field.cortextOptionGroups?.length > 0,
				} ) ),
		[ collectionFields ]
	);

	// Match once, when the collection is picked: clearing a property later is
	// a choice to keep.
	const needsMatch = !! block && !! collectionId && ! attributes.matches;
	useEffect( () => {
		if ( needsMatch && ! isResolving && fields.length ) {
			setAttributes( {
				matches: matchProperties( block.properties, fields ),
			} );
		}
	}, [ needsMatch, isResolving, fields, block, setAttributes ] );

	const placeholder = ( instructions, children ) => (
		<div { ...blockProps }>
			<Placeholder
				icon={ plugins }
				label={
					block?.title ??
					attributes.title ??
					__( 'Custom block', 'cortext' )
				}
				instructions={ instructions }
			>
				{ children }
			</Placeholder>
		</div>
	);

	const chooseBlock = ( { name: nextName, title } ) =>
		setAttributes( { name: nextName, title } );

	if ( name && ! block ) {
		return placeholder(
			canManage()
				? __(
						'This block was removed. Add it again to bring it back; its settings are still here.',
						'cortext'
				  )
				: __(
						'This block was removed. Someone who manages the site can add it again.',
						'cortext'
				  ),
			canManage() && <InstallForm onDone={ chooseBlock } />
		);
	}

	if ( ! block ) {
		return placeholder(
			__( 'Pick a block to show a collection with.', 'cortext' ),
			<div className="cortext-custom-block-picker">
				{ installed.map( ( item ) => (
					<Button
						__next40pxDefaultSize
						key={ item.name }
						variant="secondary"
						onClick={ () => chooseBlock( item ) }
					>
						{ item.title }
					</Button>
				) ) }
				{ canManage() && <InstallForm onDone={ chooseBlock } /> }
			</div>
		);
	}

	if ( ! collectionId ) {
		return placeholder(
			__( 'Pick the collection it reads.', 'cortext' ),
			<CollectionPicker
				onSelect={ ( id ) =>
					setAttributes( { collectionId: id, matches: undefined } )
				}
			/>
		);
	}

	const missing = matches
		? missingProperties( block.properties, matches )
		: [];

	return (
		<>
			<InspectorControls>
				<DataPanel
					block={ block }
					fields={ fields }
					matches={ matches ?? {} }
					onChange={ ( next ) => setAttributes( { matches: next } ) }
				/>
				<PanelCollection
					onChange={ () =>
						setAttributes( {
							collectionId: undefined,
							matches: undefined,
						} )
					}
				/>
				{ canManage() && <ManagePanel block={ block } /> }
			</InspectorControls>
			<div { ...blockProps }>
				{ missing.length > 0 && (
					<Notice status="info" isDismissible={ false }>
						{ sprintf(
							/* translators: %s: name of a property the block needs. */
							__(
								'Pick a property for “%s” in the block’s settings.',
								'cortext'
							),
							missing[ 0 ].label
						) }
					</Notice>
				) }
				{ ! missing.length && ! matches && <Spinner /> }
				{ ! missing.length && matches && (
					<BlockContent
						block={ block }
						collectionId={ collectionId }
						matches={ matches }
						isSelected={ isSelected }
					/>
				) }
			</div>
		</>
	);
}

function PanelCollection( { onChange } ) {
	return (
		<div className="cortext-custom-block-collection">
			<Button
				__next40pxDefaultSize
				variant="tertiary"
				onClick={ onChange }
			>
				{ __( 'Change collection…', 'cortext' ) }
			</Button>
		</div>
	);
}
