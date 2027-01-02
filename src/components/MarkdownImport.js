import { __, _n, sprintf } from '@wordpress/i18n';
import {
	createInterpolateElement,
	useEffect,
	useId,
	useRef,
	useState,
} from '@wordpress/element';
import {
	Button,
	CheckboxControl,
	DropZone,
	FormFileUpload,
	Notice,
	ProgressBar,
	Spinner,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHeading as Heading,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHStack as HStack,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { useNavigate } from '@tanstack/react-router';

import './MarkdownImport.scss';
import Character from './Character';
import { ImportReport } from './ImportHistory';
import { notifySidebarTreeChanged } from '../hooks/sidebarTreeInvalidation';
import { quote } from './importReport';
import { droppedFiles, pickedFiles } from './markdownUpload';
import {
	againSummary,
	fileWhy,
	propertiesChoice,
	propertiesOutcome,
} from './markdownReport';

// Documents use images and other files, so those can be chosen next to them.
const ACCEPT =
	'.zip,.md,.markdown,image/*,.pdf,.mp3,.m4a,.wav,.mp4,.mov,.webm,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.txt';

/**
 * Brings Markdown files in, once: choose them, see what's in them, and see
 * what came in. It only shows where the import is, so any page can hold it.
 *
 * @param {Object}   props
 * @param {Object}   props.markdown         What `useMarkdownImport` gives.
 * @param {Function} [props.onNotionExport] Opens the upload of a Notion
 *                                          export, which brings more than
 *                                          Notion's Markdown does.
 */
export default function MarkdownImport( { markdown, onNotionExport } ) {
	const { state, choose, start, cancel, reset } = markdown;
	const { phase } = state;

	switch ( phase ) {
		case 'uploading':
		case 'unpacking':
			return <Reading state={ state } onCancel={ cancel } />;
		case 'ready':
			return (
				<Review
					title={ state.title }
					summary={ state.summary }
					onImport={ start }
					onCancel={ cancel }
				/>
			);
		case 'importing':
			return <Importing state={ state } onStop={ cancel } />;
		case 'paused':
			return (
				<Paused
					state={ state }
					onContinue={ () => start() }
					onStop={ cancel }
				/>
			);
		case 'done':
			return <Result state={ state } onAgain={ reset } />;
		default:
			return (
				<Choose
					error={ state.error }
					isStopped={ state.isStopped }
					onChoose={ choose }
					onNotionExport={ onNotionExport }
				/>
			);
	}
}

// Each step takes the focus as it comes, so a keyboard or a screen reader
// goes on from its heading instead of from a button that's gone.
function StepHeading( { children } ) {
	const ref = useRef( null );
	useEffect( () => {
		ref.current?.focus();
	}, [] );
	return (
		<Heading
			ref={ ref }
			level={ 2 }
			tabIndex={ -1 }
			className="cortext-markdown-import__heading"
		>
			{ children }
		</Heading>
	);
}

function Choose( { error, isStopped, onChoose, onNotionExport } ) {
	const [ dropError, setDropError ] = useState( null );
	const shownError = error ?? dropError;

	return (
		<div
			className="cortext-markdown-import"
			// The drop zone below gives files but not folders, so the drop is
			// read here, while the browser still has it.
			onDropCapture={ ( event ) => {
				setDropError( null );
				droppedFiles( event.dataTransfer )
					.then( onChoose )
					.catch( ( err ) =>
						setDropError( err?.message ?? String( err ) )
					);
			} }
		>
			<StepHeading>{ __( 'Import files once', 'cortext' ) }</StepHeading>
			{ shownError && (
				<Notice status="error" isDismissible={ false }>
					{ shownError }
				</Notice>
			) }
			{ isStopped && ! shownError && (
				<Notice status="info" isDismissible={ false }>
					{ __(
						'Import stopped, so some documents may have only their title. Import the same files again to finish them.',
						'cortext'
					) }
				</Notice>
			) }
			<div className="cortext-markdown-import__drop">
				<Text>
					{ __(
						'Drop a ZIP, a folder or some files here',
						'cortext'
					) }
				</Text>
				<FormFileUpload
					accept={ ACCEPT }
					multiple
					onChange={ ( event ) =>
						onChoose( pickedFiles( event.target.files ) )
					}
					render={ ( { openFileDialog } ) => (
						<Button variant="primary" onClick={ openFileDialog }>
							{ __( 'Choose files', 'cortext' ) }
						</Button>
					) }
				/>
			</div>
			<dl className="cortext-markdown-import__apps">
				<div>
					<dt>{ __( 'Mem', 'cortext' ) }</dt>
					<dd>
						{ __(
							'In its settings, open Exports, then drop the ZIP as it comes.',
							'cortext'
						) }
					</dd>
				</div>
				<div>
					<dt>{ __( 'Obsidian', 'cortext' ) }</dt>
					<dd>{ __( 'Drop your vault’s folder.', 'cortext' ) }</dd>
				</div>
				{ onNotionExport && (
					<div>
						<dt>{ __( 'Notion', 'cortext' ) }</dt>
						<dd>
							{ createInterpolateElement(
								__(
									'<a>Upload its HTML export</a> instead, so collections come too.',
									'cortext'
								),
								{
									a: (
										<Button
											variant="link"
											onClick={ onNotionExport }
										/>
									),
								}
							) }
						</dd>
					</div>
				) }
			</dl>
			<DropZone
				label={ __( 'Drop to see what’s inside', 'cortext' ) }
				onFilesDrop={ () => {} }
			/>
		</div>
	);
}

function Reading( { state, onCancel } ) {
	const isUploading = state.phase === 'uploading';
	return (
		<div className="cortext-markdown-import">
			<StepHeading>{ __( 'Import files once', 'cortext' ) }</StepHeading>
			{ isUploading ? (
				<VStack spacing={ 2 } alignment="left">
					<Text>
						{ sprintf(
							/* translators: %d: percentage of the files uploaded */
							__( 'Uploading… %d%%', 'cortext' ),
							state.percent
						) }
					</Text>
					<ProgressBar
						className="cortext-markdown-import__progress"
						value={ state.percent }
					/>
				</VStack>
			) : (
				<HStack justify="flex-start" expanded={ false }>
					<Spinner />
					<Text>{ __( 'Reading your files…', 'cortext' ) }</Text>
				</HStack>
			) }
			<div>
				<Button variant="secondary" onClick={ onCancel }>
					{ __( 'Cancel', 'cortext' ) }
				</Button>
			</div>
		</div>
	);
}

function Review( { title, summary, onImport, onCancel } ) {
	const [ withProperties, setWithProperties ] = useState( true );
	const total = summary.documents + summary.pages + summary.collections;
	const left = [ ...summary.unreadable, ...summary.skipped ];
	const counts = [
		[
			total,
			/* translators: after a number, as in "12 documents, all private" */
			_n(
				'document, private',
				'documents, all private',
				total,
				'cortext'
			),
		],
		[
			summary.collections,
			/* translators: after a number, as in "3 of them are collections" */
			_n(
				'of them is a collection, with its documents inside',
				'of them are collections, with their documents inside',
				summary.collections,
				'cortext'
			),
		],
		[
			summary.files,
			/* translators: after a number, as in "58 images and other files" */
			_n(
				'image or other file',
				'images and other files',
				summary.files,
				'cortext'
			),
		],
	].filter( ( [ count ] ) => count > 0 );

	return (
		<div className="cortext-markdown-import">
			<StepHeading>
				{ sprintf(
					/* translators: %s: name of the ZIP, folder or file, in quotes */
					__( '%s is ready to import', 'cortext' ),
					quote( title || __( 'Markdown files', 'cortext' ) )
				) }
			</StepHeading>
			{ total > 0 && (
				<ul className="cortext-markdown-import__counts">
					{ counts.map( ( [ count, label ] ) => (
						<li key={ label }>
							<strong>{ count }</strong> <span>{ label }</span>
						</li>
					) ) }
				</ul>
			) }
			{ ( left.length > 0 || summary.remote_images > 0 ) && (
				<div className="cortext-markdown-import__aside">
					{ left.length > 0 && <LeftOut files={ left } /> }
					{ summary.remote_images > 0 && (
						<Text>
							{ sprintf(
								/* translators: %d: number of images */
								_n(
									'%d image is on another website and stays there.',
									'%d images are on other websites and stay there.',
									summary.remote_images,
									'cortext'
								),
								summary.remote_images
							) }
						</Text>
					) }
				</div>
			) }
			{ summary.title && total > 0 && (
				<Text variant="muted">
					{ sprintf(
						/* translators: %s: name of the page, in quotes */
						__(
							'Everything goes inside a page called %s.',
							'cortext'
						),
						quote( summary.title )
					) }
				</Text>
			) }
			{ summary.dated > 0 && (
				<Text variant="muted">
					{ sprintf(
						/* translators: %d: number of documents */
						_n(
							'%d document takes its created and last edited dates from its file.',
							'%d documents take their created and last edited dates from their files.',
							summary.dated,
							'cortext'
						),
						summary.dated
					) }
				</Text>
			) }
			{ summary.with_properties > 0 && (
				<CheckboxControl
					{ ...propertiesChoice( summary ) }
					checked={ withProperties }
					onChange={ setWithProperties }
					__nextHasNoMarginBottom
				/>
			) }
			<HStack justify="flex-start" expanded={ false } spacing={ 3 } wrap>
				{ total > 0 && (
					<Button
						variant="primary"
						onClick={ () => onImport( withProperties ) }
					>
						{ sprintf(
							/* translators: %d: number of documents */
							_n(
								'Import %d document',
								'Import %d documents',
								total,
								'cortext'
							),
							total
						) }
					</Button>
				) }
				<Button variant="secondary" onClick={ onCancel }>
					{ total > 0
						? __( 'Cancel', 'cortext' )
						: __( 'Choose other files', 'cortext' ) }
				</Button>
			</HStack>
		</div>
	);
}

// Files known not to come before starting, with why on request.
function LeftOut( { files } ) {
	const [ isOpen, setIsOpen ] = useState( false );
	const id = useId();
	return (
		<div>
			<Text>
				{ sprintf(
					/* translators: %d: number of files */
					_n(
						'%d file can’t be imported.',
						'%d files can’t be imported.',
						files.length,
						'cortext'
					),
					files.length
				) }
			</Text>{ ' ' }
			<Button
				variant="link"
				aria-expanded={ isOpen }
				aria-controls={ id }
				onClick={ () => setIsOpen( ( open ) => ! open ) }
			>
				{ isOpen
					? __( 'Hide them', 'cortext' )
					: __( 'See which', 'cortext' ) }
			</Button>
			<ul id={ id } hidden={ ! isOpen }>
				{ files.map( ( { path, why }, index ) => (
					<li key={ index }>
						<Text variant="muted">
							{ sprintf(
								/* translators: 1: a file's name, in quotes, 2: why it can't be imported */
								__( '%1$s: %2$s', 'cortext' ),
								quote( path ),
								fileWhy( why )
							) }
						</Text>
					</li>
				) ) }
			</ul>
		</div>
	);
}

// The character beside what's going on, as in the list of imports.
function WithCharacter( { character, children } ) {
	return (
		<div className="cortext-markdown-import__with-character">
			<div className="cortext-markdown-import__character">
				<Character state={ character } />
			</div>
			<div className="cortext-markdown-import__body">{ children }</div>
		</div>
	);
}

function Importing( { state, onStop } ) {
	return (
		<div className="cortext-markdown-import">
			<WithCharacter character="importing">
				<StepHeading>
					{ state.title
						? sprintf(
								/* translators: %s: name of the ZIP, folder or file, in quotes */
								__( 'Importing %s', 'cortext' ),
								quote( state.title )
						  )
						: __( 'Importing Markdown files', 'cortext' ) }
				</StepHeading>
				<Text variant="muted">
					{ sprintf(
						/* translators: %d: percentage of the import done */
						__(
							'%d%% done. Keep this tab open until it finishes.',
							'cortext'
						),
						state.percent
					) }
				</Text>
				<ProgressBar
					className="cortext-markdown-import__progress"
					value={ state.percent }
				/>
			</WithCharacter>
			<div>
				<Button
					variant="secondary"
					onClick={ onStop }
					disabled={ state.isStopping }
					accessibleWhenDisabled
				>
					{ state.isStopping
						? __( 'Stopping…', 'cortext' )
						: __( 'Stop', 'cortext' ) }
				</Button>
			</div>
		</div>
	);
}

function Paused( { state, onContinue, onStop } ) {
	return (
		<div className="cortext-markdown-import">
			<WithCharacter character="failed">
				<StepHeading>
					{ __( 'This import stopped halfway', 'cortext' ) }
				</StepHeading>
				<Text variant="muted">
					{ sprintf(
						/* translators: %d: percentage of the import done */
						__(
							'It got to %d%%. Continue and it goes on from there.',
							'cortext'
						),
						state.percent
					) }
				</Text>
			</WithCharacter>
			{ state.error && (
				<Notice status="error" isDismissible={ false }>
					{ state.error }
				</Notice>
			) }
			<HStack justify="flex-start" expanded={ false } spacing={ 3 } wrap>
				<Button variant="primary" onClick={ onContinue }>
					{ __( 'Continue', 'cortext' ) }
				</Button>
				<Button variant="secondary" onClick={ onStop }>
					{ __( 'Leave it as it is', 'cortext' ) }
				</Button>
			</HStack>
		</div>
	);
}

function Result( { state, onAgain } ) {
	const navigate = useNavigate();
	const { created, already, byOthers, properties, item, isBranch } = state;
	const outcome = properties ? propertiesOutcome( properties ) : [];
	const page = item?.document;

	let heading = sprintf(
		/* translators: %d: number of documents */
		_n(
			'%d document is in Cortext',
			'%d documents are in Cortext',
			created,
			'cortext'
		),
		created
	);
	if ( already ) {
		heading = againSummary(
			{ created, updated: properties?.added },
			byOthers
		);
	} else if ( ! created ) {
		heading = __( 'No documents were imported', 'cortext' );
	}

	return (
		<div className="cortext-markdown-import">
			<WithCharacter character={ created || already ? 'done' : 'failed' }>
				<StepHeading>{ heading }</StepHeading>
				{ created > 0 && (
					<Text variant="muted">
						{ __( 'Only you can see what came in.', 'cortext' ) }
					</Text>
				) }
				{ outcome.length > 0 && <Text>{ outcome.join( ' ' ) }</Text> }
			</WithCharacter>
			<HStack justify="flex-start" expanded={ false } spacing={ 3 } wrap>
				{ page && (
					<Button
						variant="primary"
						onClick={ () => {
							navigate( {
								to: '/$',
								params: { _splat: page.path },
							} );
							if ( isBranch ) {
								// The page itself is blank: what came in is
								// inside it.
								notifySidebarTreeChanged( {
									parentId: 0,
									expandId: page.id,
								} );
							}
						} }
					>
						{ sprintf(
							/* translators: %s: title of the document, in quotes */
							__( 'Open %s', 'cortext' ),
							quote( page.title || state.title )
						) }
					</Button>
				) }
				<Button variant="secondary" onClick={ onAgain }>
					{ __( 'Import more files', 'cortext' ) }
				</Button>
			</HStack>
			{ item && <ImportReport item={ item } /> }
			<Text variant="muted">
				{ __(
					'Import the same files again and only what’s new or changed comes in, as new documents. What you edited here stays.',
					'cortext'
				) }
			</Text>
		</div>
	);
}
