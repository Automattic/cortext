<?php
/**
 * Plugin Name: Cortext e2e fake Notion
 * Description: Answers Notion API requests made with the e2e token from a
 * small fixture, so import specs run without a Notion workspace. Requests
 * with any other token go to Notion as usual.
 *
 * @package Cortext
 */

declare( strict_types=1 );

defined( 'ABSPATH' ) || exit;

add_filter(
	'pre_http_request',
	static function ( $preempt, array $args, string $url ) {
		$token = (string) ( $args['headers']['Authorization'] ?? '' );
		if ( ! str_starts_with( $url, 'https://api.notion.com/v1/' ) || 'Bearer cortext-e2e-fake-notion' !== $token ) {
			return $preempt;
		}

		$id = static fn( int $number ): string => sprintf( 'e2e00000-0000-4000-8000-%012d', $number );

		$pages = array(
			1 => array( 'E2E handbook', 0 ),
			2 => array( 'E2E onboarding', 1 ),
			3 => array( 'E2E checklist', 2 ),
			4 => array( 'E2E engineering', 1 ),
		);

		$page_object = static function ( int $number ) use ( $pages, $id ): array {
			list( $title, $parent ) = $pages[ $number ];
			return array(
				'object'     => 'page',
				'id'         => $id( $number ),
				'parent'     => $parent
					? array(
						'type'    => 'page_id',
						'page_id' => $id( $parent ),
					)
					: array(
						'type'      => 'workspace',
						'workspace' => true,
					),
				'icon'       => 1 === $number
					? array(
						'type'  => 'emoji',
						'emoji' => '📘',
					)
					: null,
				'cover'      => null,
				'properties' => array(
					'title' => array(
						'id'    => 'title',
						'type'  => 'title',
						'title' => array( array( 'plain_text' => $title ) ),
					),
				),
			);
		};

		// Listed for picking only: no spec imports them.
		$data_sources       = array(
			11 => array( 'E2E tasks', 12 ),
			12 => array( 'E2E projects', 0 ),
		);
		$data_source_object = static function ( int $number ) use ( $data_sources, $id ): array {
			list( $title, $links_to ) = $data_sources[ $number ];
			return array(
				'object'          => 'data_source',
				'id'              => $id( $number ),
				'title'           => array( array( 'plain_text' => $title ) ),
				'database_parent' => array(
					'type'    => 'page_id',
					'page_id' => $id( 4 ),
				),
				'properties'      => $links_to
					? array(
						'Project' => array(
							'id'       => 'rel',
							'type'     => 'relation',
							'relation' => array( 'data_source_id' => $id( $links_to ) ),
						),
					)
					: array(),
			);
		};

		$text      = static fn( string $content ): array => array(
			'type'       => 'text',
			'plain_text' => $content,
			'text'       => array( 'content' => $content ),
		);
		$paragraph = static fn( string $block_id, array $rich_text ): array => array(
			'id'           => $block_id,
			'type'         => 'paragraph',
			'has_children' => false,
			'paragraph'    => array( 'rich_text' => $rich_text ),
		);
		$child     = static fn( int $number ): array => array(
			'id'           => $id( $number ),
			'type'         => 'child_page',
			'has_children' => true,
			'child_page'   => array( 'title' => $pages[ $number ][0] ),
		);

		$children = array(
			1 => array(
				$paragraph(
					'e2e-p1',
					array(
						$text( 'Start with ' ),
						array(
							'type'       => 'mention',
							'plain_text' => 'E2E checklist',
							'mention'    => array(
								'type' => 'page',
								'page' => array( 'id' => $id( 3 ) ),
							),
						),
					)
				),
				$child( 2 ),
				$child( 4 ),
			),
			2 => array( $child( 3 ) ),
			3 => array( $paragraph( 'e2e-p3', array( $text( 'Everything is ready.' ) ) ) ),
			4 => array( $paragraph( 'e2e-p4', array( $text( 'Ship it.' ) ) ) ),
		);

		$path   = (string) wp_parse_url( substr( $url, strlen( 'https://api.notion.com/v1' ) ), PHP_URL_PATH );
		$number = static fn( string $notion_id ): int => preg_match( '/^e2e00000-0000-4000-8000-(\d{12})$/', $notion_id, $m ) ? (int) $m[1] : 0;

		$body   = null;
		$status = 200;
		if ( '/users/me' === $path ) {
			$body = array(
				'object' => 'user',
				'type'   => 'bot',
				'bot'    => array( 'workspace_name' => 'E2E workspace' ),
			);
		} elseif ( '/search' === $path ) {
			$filter = json_decode( (string) ( $args['body'] ?? '' ), true )['filter']['value'] ?? '';
			$body   = array(
				'results'     => 'page' === $filter ? array_map( $page_object, array_keys( $pages ) ) : array_map( $data_source_object, array_keys( $data_sources ) ),
				'has_more'    => false,
				'next_cursor' => null,
			);
		} elseif ( preg_match( '#^/pages/([^/]+)$#', $path, $matches ) && isset( $pages[ $number( $matches[1] ) ] ) ) {
			$body = $page_object( $number( $matches[1] ) );
		} elseif ( preg_match( '#^/blocks/([^/]+)/children$#', $path, $matches ) ) {
			$body = array(
				'results'     => $children[ $number( $matches[1] ) ] ?? array(),
				'has_more'    => false,
				'next_cursor' => null,
			);
		} elseif ( str_ends_with( $path, '/templates' ) ) {
			$body = array(
				'templates'   => array(),
				'has_more'    => false,
				'next_cursor' => null,
			);
		} else {
			$status = 404;
			$body   = array(
				'code'    => 'object_not_found',
				'message' => 'Not in the e2e fixture.',
			);
		}

		return array(
			'headers'  => array(),
			'body'     => (string) wp_json_encode( $body ),
			'response' => array(
				'code'    => $status,
				'message' => 200 === $status ? 'OK' : 'Not Found',
			),
			'cookies'  => array(),
		);
	},
	10,
	3
);
