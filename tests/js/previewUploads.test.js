/**
 * Runs WordPress's own block editor and preview: a preview must not change how
 * the open editor uploads.
 */
import { render } from '@testing-library/react';
import { BlockPreview, privateApis } from '@wordpress/block-editor';
import { createBlock, registerBlockType } from '@wordpress/blocks';
import { select } from '@wordpress/data';

import PreviewEditor from '../../src/components/PreviewEditor';
import { getPreviewSettings } from '../../src/components/initEditor';
import { unlock } from '../../src/lock-unlock';

const { ExperimentalBlockEditorProvider } = unlock( privateApis );

describe( 'previews', () => {
	it( 'keep the upload settings of the open editor', () => {
		// What WordPress checks before converting HEIC in the browser.
		window.__clientSideMediaProcessing = true;
		window.createImageBitmap = jest.fn();
		window.OffscreenCanvas = jest.fn();
		window.ResizeObserver = class {
			observe() {}
			unobserve() {}
			disconnect() {}
		};
		const mediaUpload = jest.fn();
		const mediaFinalize = jest.fn();
		registerBlockType( 'test/text', {
			apiVersion: 3,
			title: 'Text',
			category: 'text',
		} );

		render(
			<ExperimentalBlockEditorProvider
				settings={ { mediaUpload, mediaFinalize } }
			/>
		);
		render(
			<PreviewEditor settings={ getPreviewSettings() }>
				<BlockPreview blocks={ [ createBlock( 'test/text' ) ] } />
			</PreviewEditor>
		);

		expect( select( 'core/upload-media' ).getSettings() ).toMatchObject( {
			mediaUpload,
			mediaFinalize,
		} );
		// It says that only HEIC is processed in the browser.
		expect( console ).toHaveInformed();
	} );
} );
