import { ApiProperty } from '@nestjs/swagger';
import {
  CUSTOM_SETTINGS_PAGE_GROUPS,
  type CustomSettingsPage,
} from '@platform/config/custom-settings-pages';
import { WORKSPACE_ROLE_NAMES } from '@shared-kernel/domain/value-objects/workspace-role-names';

class CustomSettingsPagePlatformPoolDto {
  @ApiProperty({
    example: 'Cloud sandboxes',
    description: 'What this deployment calls its platform pool',
  })
  readonly name: string;

  @ApiProperty({
    example: 'No setup needed.',
    description: 'One line about the pool',
  })
  readonly description: string;

  constructor(pool: NonNullable<CustomSettingsPage['platformPool']>) {
    this.name = pool.name;
    this.description = pool.description;
  }
}

export class CustomSettingsPageDto {
  @ApiProperty({
    example: 'handbook',
    description: 'The id of the page in its path, /settings/custom/{id}',
  })
  readonly id: string;

  @ApiProperty({
    example: 'Handbook',
    description: 'The text of the page in the sidebar, and its title',
  })
  readonly label: string;

  @ApiProperty({
    enum: CUSTOM_SETTINGS_PAGE_GROUPS,
    enumName: 'CustomSettingsPageGroup',
    example: 'workspace',
    description: 'The sidebar group of the page',
  })
  readonly group: CustomSettingsPage['group'];

  @ApiProperty({
    enum: WORKSPACE_ROLE_NAMES,
    isArray: true,
    example: ['owner'],
    description:
      'The workspace roles that see the page. The page must also check the role itself: this only hides it',
  })
  readonly roles: CustomSettingsPage['roles'];

  @ApiProperty({
    example: '/handbook/element.js',
    description:
      'The path on this origin of the module script that defines the element',
  })
  readonly script: string;

  @ApiProperty({
    example: 'x-handbook-page',
    description: 'The name of the custom element that the page shows',
  })
  readonly element: string;

  @ApiProperty({
    type: CustomSettingsPagePlatformPoolDto,
    nullable: true,
    description:
      'Set on the page that turns the platform pool of a workspace on and off. At most one page has it',
  })
  readonly platformPool: CustomSettingsPagePlatformPoolDto | null;

  constructor(page: CustomSettingsPage) {
    this.id = page.id;
    this.label = page.label;
    this.group = page.group;
    this.roles = page.roles;
    this.script = page.script;
    this.element = page.element;
    this.platformPool = page.platformPool
      ? new CustomSettingsPagePlatformPoolDto(page.platformPool)
      : null;
  }
}

export class CustomSettingsPagesResponseDto {
  @ApiProperty({ type: [CustomSettingsPageDto] })
  readonly pages: CustomSettingsPageDto[];

  constructor(pages: readonly CustomSettingsPage[]) {
    this.pages = pages.map((each) => new CustomSettingsPageDto(each));
  }
}
