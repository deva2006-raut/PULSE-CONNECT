import { useAuth } from '../../auth/AuthContext'
import AdminHome from './AdminHome'
import BloodBankHome from './BloodBankHome'
import DonorHome from './DonorHome'
import HospitalHome from './HospitalHome'
import PatientHome from './PatientHome'

export default function HomeScreen() {
  const { workspace } = useAuth()
  switch (workspace) {
    case 'donor':
      return <DonorHome />
    case 'hospital':
      return <HospitalHome />
    case 'blood_bank':
      return <BloodBankHome />
    case 'admin':
      return <AdminHome />
    case 'patient':
    default:
      return <PatientHome />
  }
}
