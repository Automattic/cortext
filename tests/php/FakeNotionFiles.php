<?php
/**
 * Serves the files Notion hosts to tests, and keeps the uploads they turn
 * into inside a throwaway directory.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Notion\NativeIcons;

trait FakeNotionFiles {

	/**
	 * Every file address downloaded, in order.
	 *
	 * @var string[]
	 */
	private array $file_downloads = array();

	/**
	 * File names Notion answers with a 403, as it does for an address
	 * that expired.
	 *
	 * @var string[]
	 */
	private array $expired_files = array();

	/**
	 * File names Notion answers with a 404, as it does for a file it lost.
	 *
	 * @var string[]
	 */
	private array $lost_files = array();

	/**
	 * File names served as the error page an export holds in place of a
	 * file Notion lost.
	 *
	 * @var string[]
	 */
	private array $damaged_files = array();

	/**
	 * Temporary files the downloads were written to.
	 *
	 * @var string[]
	 */
	private array $download_targets = array();

	private string $uploads_dir = '';

	/**
	 * Every Notion icon address downloaded, in order.
	 *
	 * @var string[]
	 */
	private array $icon_downloads = array();

	/**
	 * Notion icons, as `name_color`, that Notion answers with a 404.
	 *
	 * @var string[]
	 */
	private array $missing_icons = array();

	private function install_fake_notion_files(): void {
		$this->file_downloads   = array();
		$this->expired_files    = array();
		$this->lost_files       = array();
		$this->damaged_files    = array();
		$this->download_targets = array();
		$this->icon_downloads   = array();
		$this->missing_icons    = array();
		$this->uploads_dir      = trailingslashit( get_temp_dir() ) . uniqid( 'cortext-notion-uploads-', false );

		// Each test is its own import, with nothing fetched yet.
		( new \ReflectionProperty( NativeIcons::class, 'fetched' ) )->setValue( null, array() );

		add_filter( 'pre_http_request', array( $this, 'fake_notion_icon' ), 10, 3 );
		add_filter( 'pre_http_request', array( $this, 'fake_notion_file' ), 10, 3 );
		add_filter( 'upload_dir', array( $this, 'throwaway_upload_dir' ) );
	}

	private function uninstall_fake_notion_files(): void {
		remove_filter( 'pre_http_request', array( $this, 'fake_notion_icon' ), 10 );
		remove_filter( 'pre_http_request', array( $this, 'fake_notion_file' ), 10 );
		remove_filter( 'upload_dir', array( $this, 'throwaway_upload_dir' ) );

		foreach ( (array) glob( $this->uploads_dir . '/*' ) as $file ) {
			unlink( (string) $file ); // phpcs:ignore WordPress.WP.AlternativeFunctions.unlink_unlink
		}
		if ( is_dir( $this->uploads_dir ) ) {
			rmdir( $this->uploads_dir ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_rmdir
		}
	}

	/**
	 * A signed address like the ones Notion gives for a hosted file.
	 *
	 * @param string $name      File name.
	 * @param string $signature Stands in for the part that changes on
	 *                          every fetch.
	 */
	private static function notion_file_url( string $name, string $signature = 'first' ): string {
		return "https://files.notion.test/workspace/{$name}?X-Amz-Signature={$signature}";
	}

	/**
	 * A Notion file object for a file Notion hosts.
	 *
	 * @param string $name      File name.
	 * @param string $signature Signature of the address.
	 */
	private static function notion_file( string $name, string $signature = 'first' ): array {
		return array(
			'type' => 'file',
			'file' => array(
				'url'         => self::notion_file_url( $name, $signature ),
				'expiry_time' => '2026-12-01T13:00:00.000Z',
			),
		);
	}

	/**
	 * A Notion file object for an image hosted elsewhere.
	 *
	 * @param string $url Image address, on the fake `images.test` host.
	 */
	private static function external_file( string $url ): array {
		return array(
			'type'     => 'external',
			'external' => array( 'url' => $url ),
		);
	}

	/**
	 * Answers downloads from the fake file hosts, and from the address
	 * Notion serves a public page's images at, with a one-pixel PNG, a
	 * minimal PDF for a `.pdf` name or a few executable bytes for `.exe`.
	 *
	 * @param mixed  $preempt Earlier short-circuit value.
	 * @param array  $args    Request arguments.
	 * @param string $url     Request URL.
	 * @return mixed
	 */
	public function fake_notion_file( $preempt, $args, $url ) {
		if ( ! str_starts_with( (string) $url, 'https://files.notion.test/' ) && ! str_starts_with( (string) $url, 'https://images.test/' ) && ! str_starts_with( (string) $url, 'https://www.notion.so/image/' ) ) {
			return $preempt;
		}
		$this->file_downloads[]   = (string) $url;
		$this->download_targets[] = (string) $args['filename'];

		foreach ( $this->expired_files as $name ) {
			if ( str_contains( (string) $url, "/{$name}?" ) || str_ends_with( (string) $url, "/{$name}" ) ) {
				return array(
					'headers'  => array(),
					'body'     => '',
					'response' => array(
						'code'    => 403,
						'message' => 'Forbidden',
					),
					'cookies'  => array(),
				);
			}
		}

		foreach ( $this->lost_files as $name ) {
			if ( str_contains( (string) $url, "/{$name}?" ) ) {
				return array(
					'headers'  => array(),
					'body'     => '',
					'response' => array(
						'code'    => 404,
						'message' => 'Not Found',
					),
					'cookies'  => array(),
				);
			}
		}

		$damaged = array_filter( $this->damaged_files, static fn( string $name ): bool => str_contains( (string) $url, "/{$name}?" ) );
		if ( array() !== $damaged ) {
			$body = '<?xml version="1.0" encoding="UTF-8"?><Error><Code>NoSuchKey</Code></Error>';
		} elseif ( str_contains( (string) $url, '.pdf?' ) ) {
			$body = "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n";
		} elseif ( str_contains( (string) $url, '.exe?' ) ) {
			$body = "MZ\x90\x00\x03\x00\x00\x00";
		} else {
			// phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode
			$body = base64_decode( 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==' );
		}
		// phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents
		file_put_contents( (string) $args['filename'], $body );

		return array(
			'headers'  => array(),
			'body'     => '',
			'response' => array(
				'code'    => 200,
				'message' => 'OK',
			),
			'cookies'  => array(),
		);
	}

	/**
	 * One of Notion's own icons, as the API gives it.
	 *
	 * @param string $name  Icon name.
	 * @param string $color Icon color.
	 */
	private static function native_icon( string $name, string $color = 'blue' ): array {
		return array(
			'type' => 'icon',
			'icon' => array(
				'name'  => $name,
				'color' => $color,
			),
		);
	}

	/**
	 * The icon `fake_notion_icon` serves, as it's stored.
	 *
	 * @param string|null $color Palette color it's stored with, if any.
	 */
	private static function stored_native_icon( ?string $color = 'blue' ): array {
		$icon = array(
			'type'    => 'svg',
			'viewBox' => '0 0 20 20',
			'paths'   => array( array( 'd' => 'M2 2h16v16H2z' ) ),
		);
		return null === $color ? $icon : $icon + array( 'color' => $color );
	}

	/**
	 * Answers Notion's icon address the way Notion does: an SVG with a
	 * filled path, or a 404 for icons in `$missing_icons`.
	 *
	 * @param mixed  $preempt Earlier short-circuit value.
	 * @param array  $args    Request arguments.
	 * @param string $url     Request URL.
	 * @return mixed
	 */
	public function fake_notion_icon( $preempt, $args, $url ) {
		if ( ! preg_match( '#^https://www\.notion\.so/icons/([^/]+)\.svg$#', (string) $url, $matches ) ) {
			return $preempt;
		}
		$this->icon_downloads[] = (string) $url;
		$missing                = in_array( $matches[1], $this->missing_icons, true );

		return array(
			'headers'  => array(),
			'body'     => $missing
				? '{"isNotionError":true,"name":"NotFoundError"}'
				: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="#337ea9"><path d="M2 2h16v16H2z" fill="#337ea9"></path></svg>',
			'response' => array(
				'code'    => $missing ? 404 : 200,
				'message' => $missing ? 'Not Found' : 'OK',
			),
			'cookies'  => array(),
		);
	}

	/**
	 * Points uploads at a directory the test removes afterwards.
	 *
	 * @param array $dirs Upload directory data.
	 */
	public function throwaway_upload_dir( array $dirs ): array {
		$dirs['path']    = $this->uploads_dir;
		$dirs['basedir'] = $this->uploads_dir;
		$dirs['url']     = 'http://example.org/wp-content/uploads';
		$dirs['baseurl'] = 'http://example.org/wp-content/uploads';
		$dirs['subdir']  = '';

		return $dirs;
	}
}
