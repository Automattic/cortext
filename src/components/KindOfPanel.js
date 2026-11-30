import { Button, Dropdown, Notice, PanelBody } from '@wordpress/components';
import { __, _n, sprintf } from '@wordpress/i18n';

import CollectionPicker from '../blocks/data-view/CollectionPicker';
import useCollectionKindOf from '../hooks/useCollectionKindOf';

// Inspector panel where a collection says it is a kind of another one:
// Authors is a kind of People. Its documents then join that collection too.
export default function KindOfPanel( { collectionId } ) {
	const { collections, remaining, isResolving, isSaving, error, setKindOf } =
		useCollectionKindOf( collectionId );
	const current = collections[ 0 ] ?? null;
	// A collection the user can't read comes without its title.
	const currentTitle =
		current?.title ?? __( "A collection you can't open", 'cortext' );
	const isBusy = isResolving || isSaving;

	return (
		<PanelBody title={ __( 'Kind of', 'cortext' ) } initialOpen={ false }>
			<div className="cortext-document-inspector__tools">
				<p className="cortext-document-inspector__help">
					{ __(
						'Documents in this collection also join the one you pick and get its properties. Clearing it later leaves them there.',
						'cortext'
					) }
				</p>
				<div className="cortext-document-inspector__control-row">
					<Dropdown
						contentClassName="cortext-data-view-toolbar-popover"
						popoverProps={ { placement: 'left-start' } }
						renderToggle={ ( { isOpen, onToggle } ) => (
							<Button
								variant="secondary"
								onClick={ onToggle }
								aria-expanded={ isOpen }
								disabled={ isBusy }
								__next40pxDefaultSize
							>
								{ current
									? currentTitle
									: __( 'Choose a collection', 'cortext' ) }
							</Button>
						) }
						renderContent={ ( { onClose } ) => (
							<div className="cortext-data-view-toolbar-popover__content">
								<CollectionPicker
									selectedId={ current?.id }
									excludeId={ collectionId }
									onSelect={ ( id ) => {
										setKindOf( [ id ] );
										onClose();
									} }
								/>
							</div>
						) }
					/>
					{ current ? (
						<Button
							variant="tertiary"
							onClick={ () => setKindOf( [] ) }
							disabled={ isBusy }
							__next40pxDefaultSize
						>
							{ __( 'Clear', 'cortext' ) }
						</Button>
					) : null }
				</div>
				{ isSaving && remaining > 0 ? (
					<p
						className="cortext-document-inspector__help"
						role="status"
					>
						{ sprintf(
							/* translators: 1: collection title. 2: number of documents left. */
							_n(
								'Adding documents to “%1$s”… %2$d left',
								'Adding documents to “%1$s”… %2$d left',
								remaining,
								'cortext'
							),
							currentTitle,
							remaining
						) }
					</p>
				) : null }
				{ error ? (
					<Notice
						status="error"
						isDismissible={ false }
						actions={
							remaining > 0
								? [
										{
											label: __( 'Try again', 'cortext' ),
											onClick: () =>
												setKindOf(
													collections.map(
														( { id } ) => id
													)
												),
										},
								  ]
								: []
						}
					>
						{ error.message ??
							__(
								"Couldn't set what this is a kind of.",
								'cortext'
							) }
					</Notice>
				) : null }
			</div>
		</PanelBody>
	);
}
