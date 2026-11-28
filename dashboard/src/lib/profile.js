import { useMutation } from '@tanstack/react-query';
import { genderToApi, removeMyPhoto, updateMyProfile } from '../api/employees';
import { uploadMyPhoto } from '../api/upload';
import { useAuth } from '../context/AuthContext';

/** Isian form profil (bentuk lama) -> body PATCH /employees/me. */
const toProfileBody = (values) => ({
  fullName: values.full_name.trim(),
  phone: values.phone.trim() || null,
  gender: genderToApi(values.gender),
  birthDate: values.birth_date || null,
});

/** Setelah berhasil, profil di AuthContext dimuat ulang (header dan form ikut berubah). */
function useProfileMutation(mutationFn) {
  const { refreshProfile } = useAuth();
  return useMutation({ mutationFn, onSuccess: () => refreshProfile().catch(() => null) });
}

/** Simpan data diri: nama, telepon, gender, tanggal lahir. Field organisasi tidak pernah dikirim. */
export const useUpdateMyProfile = () => useProfileMutation((values) => updateMyProfile(toProfileBody(values)));

/** Ganti foto: presigned upload ke storage, lalu konfirmasi key (server mengecek isi file). */
export const useUploadMyPhoto = () => useProfileMutation(uploadMyPhoto);

/** Hapus foto profil (idempoten). */
export const useRemoveMyPhoto = () => useProfileMutation(() => removeMyPhoto());
