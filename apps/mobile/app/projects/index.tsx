import { API } from '@jarvis/types';
import { useRouter } from 'expo-router';
import { FolderKanban, Plus } from '@/components/icons';
import { View } from 'react-native';
import { Button, IconButton } from '@/components/button';
import { Empty, Loaded } from '@/components/feedback';
import { Header, Screen } from '@/components/screen';
import { Divider, Row, Section } from '@/components/surface';
import { Text } from '@/components/text';
import { useTranslation } from '@/i18n';
import { useApi } from '@/services/query';

export default function Projects() {
  const { t } = useTranslation();
  const router = useRouter();
  const projects = useApi(API.listProjects);
  const open = (id: string) => router.push({ pathname: '/projects/[id]', params: { id } });
  return (
    <Screen
      header={
        <Header
          title={t('projects.title')}
          actions={
            <IconButton
              icon={Plus}
              size={25}
              label={t('projects.new')}
              onPress={() => open('new')}
            />
          }
        />
      }
    >
      <Loaded query={projects}>
        {({ items }) =>
          items.length === 0 ? (
            <Empty
              icon={FolderKanban}
              title={t('projects.empty')}
              text={t('projects.emptyText')}
              action={
                <Button kind="primary" label={t('projects.new')} onPress={() => open('new')} />
              }
            />
          ) : (
            <Section>
              {items.map((project, index) => (
                <View key={project.id}>
                  {index > 0 && <Divider />}
                  <Row
                    icon={FolderKanban}
                    title={project.name}
                    subtitle={
                      project.status === 'active'
                        ? project.description
                        : t(`projects.status.${project.status}`)
                    }
                    trailing={
                      project.openTodos + project.doneTodos > 0 ? (
                        <Text variant="caption" tone="muted">
                          {t('projects.progress', {
                            done: project.doneTodos,
                            total: project.openTodos + project.doneTodos,
                          })}
                        </Text>
                      ) : undefined
                    }
                    onPress={() => open(project.id)}
                  />
                </View>
              ))}
            </Section>
          )
        }
      </Loaded>
    </Screen>
  );
}
