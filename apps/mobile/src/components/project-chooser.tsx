import { API } from '@jarvis/types';
import { FolderKanban } from '@/components/icons';
import { useTranslation } from '@/i18n';
import { useApi } from '@/services/query';
import { choose } from '@/stores/feedback';
import { Labelled } from './form';
import { Row, Section } from './surface';

/** Which project something belongs to. Not shown to those who use no projects. */
export function ProjectChooser({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (projectId: string | null) => void;
}) {
  const { t } = useTranslation();
  const projects = useApi(API.listProjects).data?.items ?? [];
  if (projects.length === 0) return null;
  const pick = async () => {
    const chosen = await choose({
      title: t('projects.one'),
      selected: value,
      choices: [
        { value: null, label: t('common.none') },
        ...projects
          .filter((project) => project.status === 'active' || project.id === value)
          .map((project) => ({ value: project.id as string | null, label: project.name })),
      ],
    });
    if (chosen !== undefined) onChange(chosen);
  };
  return (
    <Labelled label={t('projects.one')}>
      <Section>
        <Row
          icon={FolderKanban}
          title={projects.find((project) => project.id === value)?.name ?? t('common.none')}
          onPress={() => void pick()}
        />
      </Section>
    </Labelled>
  );
}
