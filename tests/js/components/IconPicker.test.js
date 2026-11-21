import { act, fireEvent, render, screen } from '@testing-library/react';

const mockEditEntityRecord = jest.fn();
const mockSaveEditedEntityRecord = jest.fn();

jest.mock( '@wordpress/core-data', () => ( {
	__esModule: true,
	store: 'core',
} ) );

jest.mock( '@wordpress/components', () => {
	const { forwardRef } = jest.requireActual( 'react' );
	return {
		__esModule: true,
		Button: ( { children, onClick } ) => (
			<button type="button" onClick={ onClick }>
				{ children }
			</button>
		),
		Spinner: () => null,
		Dropdown: forwardRef(
			( { open, onToggle, renderToggle, renderContent }, ref ) => (
				<div ref={ ref }>
					{ renderToggle( {
						isOpen: open,
						onToggle: () => onToggle( ! open ),
					} ) }
					{ open && renderContent() }
				</div>
			)
		),
	};
} );

jest.mock( '@wordpress/data', () => ( {
	__esModule: true,
	useDispatch: () => ( {
		editEntityRecord: mockEditEntityRecord,
		saveEditedEntityRecord: mockSaveEditedEntityRecord,
	} ),
} ) );

jest.mock( '../../../src/components/DocumentIcon', () => ( {
	__esModule: true,
	default: () => null,
} ) );

jest.mock( '../../../src/components/MediaPicker', () => ( {
	__esModule: true,
	default: () => null,
} ) );

jest.mock( '@wordpress/block-editor', () => ( {
	MediaUploadCheck: ( { children } ) => children,
} ) );

jest.mock( '@emoji-mart/react', () => ( {
	__esModule: true,
	default: () => null,
} ) );

jest.mock( '@emoji-mart/data', () => ( {
	__esModule: true,
	default: { emojis: {} },
} ) );

import DocumentIdentityControls, {
	IconPicker,
} from '../../../src/components/DocumentIdentityControls';

const EMOJI_ICON = JSON.stringify( { type: 'emoji', value: '💡' } );

const toggle = ( { onToggle } ) => (
	<button type="button" onClick={ onToggle }>
		Open picker
	</button>
);

// The emoji tab is lazy, so let it resolve inside act.
async function openPicker() {
	await act( async () => {
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Open picker' } )
		);
	} );
}

describe( 'IconPicker', () => {
	it( 'hides the Upload tab unless asked for it', async () => {
		render(
			<IconPicker
				value={ EMOJI_ICON }
				onChange={ jest.fn() }
				renderToggle={ toggle }
			/>
		);
		await openPicker();

		expect( screen.getByRole( 'tab', { name: 'Emoji' } ) ).toBeVisible();
		expect( screen.getByRole( 'tab', { name: 'Icons' } ) ).toBeVisible();
		expect(
			screen.queryByRole( 'tab', { name: 'Upload' } )
		).not.toBeInTheDocument();
	} );

	it( 'reports a removal as an empty value', async () => {
		const onChange = jest.fn();
		render(
			<IconPicker
				value={ EMOJI_ICON }
				onChange={ onChange }
				renderToggle={ toggle }
			/>
		);
		await openPicker();
		fireEvent.click( screen.getByRole( 'button', { name: 'Remove' } ) );

		expect( onChange ).toHaveBeenCalledWith( '' );
	} );

	it( 'offers no Remove button without an icon', async () => {
		render(
			<IconPicker
				value=""
				onChange={ jest.fn() }
				renderToggle={ toggle }
			/>
		);
		await openPicker();

		expect(
			screen.queryByRole( 'button', { name: 'Remove' } )
		).not.toBeInTheDocument();
	} );
} );

describe( 'DocumentIdentityControls', () => {
	beforeEach( () => {
		jest.useFakeTimers();
		mockEditEntityRecord.mockClear();
		mockSaveEditedEntityRecord.mockClear();
	} );

	afterEach( () => {
		jest.useRealTimers();
	} );

	it( 'writes the meta and debounces the save', async () => {
		render(
			<DocumentIdentityControls
				postId={ 7 }
				postType="crtxt_document"
				currentIcon={ EMOJI_ICON }
				renderToggle={ toggle }
			/>
		);
		await openPicker();
		expect( screen.getByRole( 'tab', { name: 'Upload' } ) ).toBeVisible();
		fireEvent.click( screen.getByRole( 'button', { name: 'Remove' } ) );

		expect( mockEditEntityRecord ).toHaveBeenCalledWith(
			'postType',
			'crtxt_document',
			7,
			{ meta: { cortext_document_icon: '' } }
		);
		expect( mockSaveEditedEntityRecord ).not.toHaveBeenCalled();

		act( () => jest.advanceTimersByTime( 600 ) );
		expect( mockSaveEditedEntityRecord ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'flushes a pending save when the popover closes', async () => {
		render(
			<DocumentIdentityControls
				postId={ 7 }
				postType="crtxt_document"
				currentIcon={ EMOJI_ICON }
				renderToggle={ toggle }
			/>
		);
		await openPicker();
		fireEvent.click( screen.getByRole( 'button', { name: 'Remove' } ) );
		await openPicker();

		expect( mockSaveEditedEntityRecord ).toHaveBeenCalledTimes( 1 );
		act( () => jest.advanceTimersByTime( 600 ) );
		expect( mockSaveEditedEntityRecord ).toHaveBeenCalledTimes( 1 );
	} );
} );
