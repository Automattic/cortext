<?php
/**
 * Tests for the server-side data-view block registration.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Admin\Screen;
use Cortext\Block\DataView;
use Cortext\Frontend\Assets;
use WP_Block_Type_Registry;
use WorDBless\BaseTestCase;

final class Test_Data_View_Block extends BaseTestCase {

	/**
	 * Doing-it-wrong notices captured while registering the block.
	 *
	 * @var string[]
	 */
	private array $doing_it_wrong_messages = array();

	public function set_up(): void {
		parent::set_up();

		$this->unregister_data_view_block();
		add_action( 'doing_it_wrong_run', array( $this, 'capture_doing_it_wrong' ), 10, 3 );
		// The plugin registers the public stylesheet on `init`.
		( new Assets() )->register_style();
	}

	public function tear_down(): void {
		remove_action( 'doing_it_wrong_run', array( $this, 'capture_doing_it_wrong' ), 10 );
		$this->unregister_data_view_block();
		wp_dequeue_style( 'cortext-frontend' );
		wp_dequeue_style( 'cortext-wp-editor' );
		$GLOBALS['current_screen'] = null; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- Back to the front end for the next test.

		parent::tear_down();
	}

	public function test_register_block_uses_valid_metadata_when_build_is_missing(): void {
		( new DataView() )->register_block();

		$registry = WP_Block_Type_Registry::get_instance();
		$block    = $registry->get_registered( DataView::BLOCK_NAME );

		$this->assertSame( array(), $this->doing_it_wrong_messages );
		$this->assertNotFalse( $block );
		$this->assertSame( DataView::BLOCK_NAME, $block->name );
		$this->assertIsCallable( $block->render_callback );
	}

	public function test_register_styles_the_block_in_wordpress_block_editors(): void {
		$data_view = new DataView();
		$data_view->register();

		$this->assertSame( 10, has_action( 'enqueue_block_assets', array( $data_view, 'enqueue_post_editor_styles' ) ) );

		remove_action( 'init', array( $data_view, 'register_block' ) );
		remove_action( 'enqueue_block_assets', array( $data_view, 'enqueue_post_editor_styles' ) );
	}

	public function test_wordpress_editors_get_the_entry_that_registers_the_block(): void {
		$asset_path    = CORTEXT_PATH . 'build/wp-editor.asset.php';
		$created_asset = ! file_exists( $asset_path );
		$created_dir   = ! is_dir( dirname( $asset_path ) );
		if ( $created_asset ) {
			wp_mkdir_p( dirname( $asset_path ) );
			file_put_contents( $asset_path, "<?php return array( 'dependencies' => array( 'wp-blocks' ), 'version' => 'abc' );" ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents
		}

		try {
			( new Assets() )->enqueue_wp_editor();
		} finally {
			if ( $created_asset ) {
				unlink( $asset_path ); // phpcs:ignore WordPress.WP.AlternativeFunctions.unlink_unlink
			}
			if ( $created_dir ) {
				rmdir( dirname( $asset_path ) ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_rmdir
			}
		}

		$this->assertTrue( wp_script_is( 'cortext-wp-editor', 'enqueued' ) );
		$this->assertContains( 'wp-blocks', wp_scripts()->registered['cortext-wp-editor']->deps );
		wp_dequeue_script( 'cortext-wp-editor' );
		wp_deregister_script( 'cortext-wp-editor' );
	}

	public function test_post_editor_styles_load_the_frontend_stylesheet_into_the_canvas(): void {
		$this->open_block_editor();
		// Core turns editor styles off while it gathers the canvas assets.
		add_filter( 'should_load_block_editor_scripts_and_styles', '__return_false' );

		( new DataView() )->enqueue_post_editor_styles();

		remove_filter( 'should_load_block_editor_scripts_and_styles', '__return_false' );
		$this->assertTrue( wp_style_is( 'cortext-frontend', 'enqueued' ) );
		$this->assertFalse( wp_script_is( 'cortext-frontend', 'enqueued' ) );
	}

	public function test_post_editor_styles_load_on_the_widgets_editor_page(): void {
		set_current_screen( 'widgets' );
		get_current_screen()->is_block_editor( true );

		( new DataView() )->enqueue_post_editor_styles();

		$this->assertTrue( wp_style_is( 'cortext-frontend', 'enqueued' ) );
		$this->assertTrue( wp_style_is( 'cortext-wp-editor', 'enqueued' ) );
	}

	public function test_post_editor_styles_skip_the_editor_page_around_the_canvas(): void {
		$this->open_block_editor();

		( new DataView() )->enqueue_post_editor_styles();

		$this->assertFalse( wp_style_is( 'cortext-frontend', 'enqueued' ) );
	}

	public function test_post_editor_styles_skip_the_cortext_app(): void {
		set_current_screen( Screen::HOOK_SUFFIX );

		( new DataView() )->enqueue_post_editor_styles();

		$this->assertFalse( wp_style_is( 'cortext-frontend', 'enqueued' ) );
	}

	public function test_post_editor_styles_skip_the_front_end(): void {
		( new DataView() )->enqueue_post_editor_styles();

		$this->assertFalse( wp_style_is( 'cortext-frontend', 'enqueued' ) );
	}

	public function capture_doing_it_wrong( string $function_name, string $message, string $version ): void {
		unset( $version );

		$this->doing_it_wrong_messages[] = "{$function_name}: {$message}";
	}

	private function open_block_editor(): void {
		set_current_screen( 'post' );
		get_current_screen()->is_block_editor( true );
	}

	private function unregister_data_view_block(): void {
		$registry = WP_Block_Type_Registry::get_instance();
		if ( $registry->is_registered( DataView::BLOCK_NAME ) ) {
			$registry->unregister( DataView::BLOCK_NAME );
		}
	}
}
