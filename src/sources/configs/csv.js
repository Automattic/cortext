import apiFetch from '@wordpress/api-fetch';
import {
	Notice,
	SelectControl,
	Spinner,
	TextControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { useEffect, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { addQueryArgs } from '@wordpress/url';

import { registerSourceConfig } from '../registry';

export const CSV_SOURCE = 'csv';

const COLUMNS_PATH = '/cortext/v1/sources/csv/columns';

// How long typing pauses before the columns load.
const COLUMNS_DELAY = 400;

/**
 * Whether an address looks complete enough to read: `https://`, a host
 * with a dot, and a path. The server has the last word.
 *
 * @param {string} text Typed address.
 * @return {boolean} True when it looks like one.
 */
export function looksLikeCsvAddress( text ) {
	return /^https:\/\/[^\s/]+\.[^\s/]+\/\S+$/i.test( ( text ?? '' ).trim() );
}

/**
 * The address of the file, then which columns give the title and tell
 * documents apart.
 *
 * @param {Object}   props
 * @param {Object}   props.config   Settings so far.
 * @param {Function} props.onChange Takes the new settings.
 */
export function CsvConfig( { config, onChange } ) {
	const url = ( config.url ?? '' ).trim();
	const [ columns, setColumns ] = useState( null );
	const [ error, setError ] = useState( null );
	const [ isLoading, setIsLoading ] = useState( false );

	useEffect( () => {
		setColumns( null );
		setError( null );
		if ( ! looksLikeCsvAddress( url ) ) {
			setIsLoading( false );
			return;
		}
		let cancelled = false;
		setIsLoading( true );
		const timer = setTimeout( () => {
			apiFetch( { path: addQueryArgs( COLUMNS_PATH, { url } ) } )
				.then( ( found ) => {
					if ( cancelled ) {
						return;
					}
					setColumns( found );
					onChange( {
						...config,
						title_column: found.includes( config.title_column )
							? config.title_column
							: found[ 0 ],
						id_column: found.includes( config.id_column )
							? config.id_column
							: found[ 0 ],
					} );
				} )
				.catch(
					( err ) =>
						! cancelled && setError( err?.message ?? String( err ) )
				)
				.finally( () => ! cancelled && setIsLoading( false ) );
		}, COLUMNS_DELAY );
		return () => {
			cancelled = true;
			clearTimeout( timer );
		};
		// Loads again only when the address changes.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ url ] );

	const options = ( columns ?? [] ).map( ( column ) => ( {
		value: column,
		label: column,
	} ) );

	return (
		<VStack spacing={ 4 } alignment="stretch">
			<TextControl
				__nextHasNoMarginBottom
				__next40pxDefaultSize
				label={ __( 'CSV address', 'cortext' ) }
				placeholder="https://"
				help={ __(
					'For a Google Sheet, use File > Share > Publish to web, pick CSV, and paste the link here.',
					'cortext'
				) }
				type="url"
				value={ config.url ?? '' }
				onChange={ ( next ) =>
					// Another file has other columns.
					onChange(
						next.trim() === url
							? { ...config, url: next }
							: { url: next }
					)
				}
				spellCheck={ false }
			/>
			{ isLoading && <Spinner /> }
			{ error && (
				<Notice status="error" isDismissible={ false }>
					{ error }
				</Notice>
			) }
			{ columns && (
				<>
					<SelectControl
						__nextHasNoMarginBottom
						__next40pxDefaultSize
						label={ __( 'Title column', 'cortext' ) }
						help={ __( 'Names each document.', 'cortext' ) }
						value={ config.title_column ?? '' }
						options={ options }
						onChange={ ( column ) =>
							onChange( { ...config, title_column: column } )
						}
					/>
					<SelectControl
						__nextHasNoMarginBottom
						__next40pxDefaultSize
						label={ __( 'Unique column', 'cortext' ) }
						help={ __(
							'A value no two lines share, like an ID or an email. Lines without one, or with one already taken, are left out.',
							'cortext'
						) }
						value={ config.id_column ?? '' }
						options={ options }
						onChange={ ( column ) =>
							onChange( { ...config, id_column: column } )
						}
					/>
				</>
			) }
		</VStack>
	);
}

registerSourceConfig( CSV_SOURCE, {
	Config: CsvConfig,
	isReady: ( config ) =>
		looksLikeCsvAddress( config?.url ) &&
		Boolean( config?.title_column ) &&
		Boolean( config?.id_column ),
} );
