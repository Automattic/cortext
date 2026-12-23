<?php
/**
 * Tests for installing custom blocks.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Block\CustomBlock;
use Cortext\CustomBlocks\Library;
use WorDBless\BaseTestCase;

final class Test_Custom_Blocks extends BaseTestCase {

	private const URL = 'https://blocks.example.com/tracker/';

	private array $files = array();

	private array $requested = array();

	public function set_up(): void {
		parent::set_up();
		$this->files = array(
			'cortext-block.json' => (string) wp_json_encode( $this->manifest() ),
			'index.html'         => '<p>Tracker</p>',
		);
		add_filter( 'pre_http_request', array( $this, 'serve' ), 10, 3 );
	}

	public function tear_down(): void {
		remove_filter( 'pre_http_request', array( $this, 'serve' ), 10 );
		parent::tear_down();
	}

	public function serve( mixed $response, array $args, string $url ): array {
		$this->requested[] = $url;
		$body              = $this->files[ substr( $url, strlen( self::URL ) ) ] ?? null;
		return array(
			'headers'  => array(),
			'body'     => (string) $body,
			'response' => array(
				'code'    => null === $body ? 404 : 200,
				'message' => '',
			),
			'cookies'  => array(),
			'filename' => null,
		);
	}

	public function test_fetch_accepts_the_folder_or_the_manifest(): void {
		foreach ( array( self::URL, rtrim( self::URL, '/' ), self::URL . 'cortext-block.json' ) as $url ) {
			$block = Library::fetch( $url );
			$this->assertIsArray( $block );
			$this->assertSame( self::URL, $block['source'] );
			$this->assertSame( '<p>Tracker</p>', $block['code'] );
		}
	}

	public function test_hash_covers_the_code_and_what_it_reads(): void {
		$first = Library::fetch( self::URL )['hash'];

		$this->files['index.html'] = '<p>Other</p>';
		$this->assertNotSame( $first, Library::fetch( self::URL )['hash'] );

		$this->files['index.html'] = '<p>Tracker</p>';
		$manifest                  = $this->manifest();
		$manifest['properties'][]  = array(
			'key'   => 'due',
			'types' => array( 'date' ),
		);
		$this->files['cortext-block.json'] = (string) wp_json_encode( $manifest );
		$this->assertNotSame( $first, Library::fetch( self::URL )['hash'] );
	}

	public function test_does_not_install_what_was_not_accepted(): void {
		$hash                      = Library::fetch( self::URL )['hash'];
		$this->files['index.html'] = '<p>Swapped</p>';

		$result = Library::install( self::URL, $hash );

		$this->assertWPErrorCode( 'cortext_custom_block_changed', $result );
	}

	public function test_refuses_a_file_over_the_limit(): void {
		$this->files['index.html'] = str_repeat( 'a', 262145 );
		$this->assertWPErrorCode( 'cortext_custom_block_too_big', Library::fetch( self::URL ) );
	}

	public function test_says_when_the_link_is_private(): void {
		$this->files = array();
		$this->assertWPErrorCode( 'cortext_custom_block_unreachable', Library::fetch( self::URL ) );
	}

	/**
	 * Manifests Cortext refuses.
	 *
	 * @return array<string,array{array<string,mixed>}>
	 */
	public static function invalid_manifests(): array {
		return array(
			'name with spaces'       => array( array( 'name' => 'My block' ) ),
			'no title'               => array( array( 'title' => '' ) ),
			'no version'             => array( array( 'version' => '' ) ),
			'entry on another host'  => array( array( 'entry' => 'https://other.example/index.html' ) ),
			'entry in a parent'      => array( array( 'entry' => '../index.html' ) ),
			'property without types' => array( array( 'properties' => array( array( 'key' => 'status' ) ) ) ),
			'property that names people' => array(
				array(
					'properties' => array(
						array(
							'key'   => 'owner',
							'types' => array( 'person' ),
						),
					),
				),
			),
		);
	}

	/**
	 * @dataProvider invalid_manifests
	 *
	 * @param array $changes Changes over a valid manifest.
	 */
	public function test_refuses_an_invalid_manifest( array $changes ): void {
		$this->assertWPErrorCode( 'cortext_custom_block_invalid', Library::validate_manifest( array_merge( $this->manifest(), $changes ) ) );
	}

	public function test_visitors_can_read_only_the_matched_properties(): void {
		$this->assertSame(
			array(
				'field-12' => true,
				'field-15' => true,
			),
			CustomBlock::row_keys(
				array(
					array( 'matches' => array( 'status' => 12 ) ),
					array( 'matches' => array( 'group' => 15 ) ),
					array(),
				)
			)
		);
	}

	private function assertWPErrorCode( string $code, mixed $result ): void {
		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( $code, $result->get_error_code() );
	}

	private function manifest(): array {
		return array(
			'name'       => 'tracker',
			'title'      => 'Tracker',
			'version'    => '1.0.0',
			'properties' => array(
				array(
					'key'      => 'status',
					'label'    => 'Status',
					'types'    => array( 'select' ),
					'required' => true,
				),
			),
		);
	}
}
