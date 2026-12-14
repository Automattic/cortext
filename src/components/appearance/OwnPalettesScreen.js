import { Button, DropdownMenu, Icon } from '@wordpress/components';
import { __, sprintf } from '@wordpress/i18n';
import {
	check,
	copy,
	moreVertical,
	pencil,
	plus,
	trash,
} from '@wordpress/icons';

import PaletteSwatches from './PaletteSwatches';

// Where palettes of your own are made and managed. They're picked on
// Colors, like any other.
export default function OwnPalettesScreen( {
	palettes,
	lightPalette,
	darkPalette,
	onNew,
	onEdit,
	onDuplicate,
	onDelete,
} ) {
	const own = palettes.filter( ( palette ) => palette.colors );
	const selected = { light: lightPalette, dark: darkPalette };
	const groups = [
		{ scheme: 'dark', title: __( 'For dark mode', 'cortext' ) },
		{ scheme: 'light', title: __( 'For light mode', 'cortext' ) },
	];

	return (
		<>
			<p className="cortext-appearance__description">
				{ own.length
					? __(
							'Each one is for light or dark mode, from its background color. Pick them on Colors, under “Yours”.',
							'cortext'
					  )
					: __(
							'Make a palette from four colors: background, sidebar, text and accent. Its background decides whether it’s for light or dark mode.',
							'cortext'
					  ) }
			</p>
			{ groups.map( ( { scheme, title } ) => {
				const list = own.filter(
					( palette ) => palette.scheme === scheme
				);
				return list.length ? (
					<div key={ scheme } className="cortext-appearance__section">
						<h3 className="cortext-appearance__title">{ title }</h3>
						<ul className="cortext-appearance__options">
							{ list.map( ( palette ) => (
								<li
									key={ palette.id }
									className="cortext-appearance__option"
								>
									<span className="cortext-appearance__option-label">
										<PaletteSwatches
											swatches={ palette.swatches }
										/>
										<span className="cortext-appearance__option-name">
											{ palette.label }
										</span>
										{ selected[ scheme ] === palette.id ? (
											<>
												<Icon
													icon={ check }
													size={ 20 }
													className="cortext-appearance__check"
												/>
												<span className="screen-reader-text">
													{ __(
														'In use',
														'cortext'
													) }
												</span>
											</>
										) : null }
									</span>
									<DropdownMenu
										icon={ moreVertical }
										label={ sprintf(
											/* translators: %s: palette name. */
											__( 'Actions for %s', 'cortext' ),
											palette.label
										) }
										controls={ [
											{
												title: __( 'Edit', 'cortext' ),
												icon: pencil,
												onClick: () =>
													onEdit( palette ),
											},
											{
												title: __(
													'Duplicate',
													'cortext'
												),
												icon: copy,
												onClick: () =>
													onDuplicate( palette ),
											},
											{
												title: __(
													'Delete',
													'cortext'
												),
												icon: trash,
												onClick: () =>
													onDelete( palette ),
											},
										] }
										toggleProps={ { size: 'small' } }
									/>
								</li>
							) ) }
						</ul>
					</div>
				) : null;
			} ) }
			<Button
				className="cortext-appearance__new"
				variant="secondary"
				icon={ plus }
				onClick={ onNew }
			>
				{ __( 'New palette', 'cortext' ) }
			</Button>
		</>
	);
}
